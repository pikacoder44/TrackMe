
/**
 * TrackMe Extension - automatic sync engine.
 *
 * Owns the offline event queue and uploads it with no user action:
 *  - Event driven: a new event is uploaded within SYNC_MIN_INTERVAL_MS
 *    (2s) while the background worker is alive. A request is only made when
 *    the queue has events, so an idle queue costs nothing.
 *  - Single flight: only one upload runs at a time, and queue writes are
 *    serialized, so an event added mid-upload is never overwritten or lost.
 *  - Retries: failed uploads back off 2s, 4s, 8s ... up to 60s. Events stay in
 *    the queue until the server confirms them, and keep their UUID
 *    idempotency keys, so a retry after a half-finished request cannot
 *    create duplicates.
 *  - Browser limits: MV3 workers can be suspended and timers die with them.
 *    The caller keeps a chrome.alarms fallback (and wake-up hooks) that call
 *    schedule() again, so the queue is always picked up again.
 *
 * All browser access is injected, so this file is also unit tested in Node.
 */
(function (root) {
  "use strict";

  const SYNC_MIN_INTERVAL_MS = 2000;
  const BATCH_SIZE = 50;
  // Request-body budget. The server refuses bodies over 2 MB (HTTP 413); 256 KB
  // keeps normal traffic far below that, and below the 512 KB of older servers.
  const BODY_BUDGET_BYTES = 256 * 1024;
  const SERVER_BODY_LIMIT_BYTES = 2 * 1024 * 1024;
  const MAX_BATCHES_PER_RUN = 10;
  const MAX_BACKOFF_MS = 60000;
  const MAX_QUEUE_SIZE = 1000;

  const utf8Length = (text) => new TextEncoder().encode(text).length;

  /** The exact request body for one upload. Used by the sender and by batching. */
  function buildSyncBody(sessionId, events) {
    return JSON.stringify({ session_id: sessionId, events });
  }

  function backoffDelay(failures) {
    return Math.min(MAX_BACKOFF_MS, SYNC_MIN_INTERVAL_MS * 2 ** Math.max(0, failures - 1));
  }

  /**
   * deps:
   *  getStorage(keys) / setStorage(items)  chrome.storage.local wrappers
   *  send(sessionId, batch) -> { ok: true } | { ok: false, kind }
   *      kind: "auth" (not allowed, wait for approval/sign-in),
   *            "offline" (network down), "retry" (server error) or
   *            "too_large" (HTTP 413: the request itself is too big).
   *  now(), setTimer(fn, ms), clearTimer(id)
   */
  function createSyncEngine(deps) {
    const now = deps.now || Date.now;
    const setTimer = deps.setTimer || ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = deps.clearTimer || ((id) => clearTimeout(id));

    let writeChain = Promise.resolve();
    let inflight = null;
    let timer = null;
    let failures = 0;
    let lastRunAt = 0;
    let rerun = false;
    let lastState = null;
    // Byte budget for one request body. The server's limit is a fixed number
    // of bytes, so a 413 teaches it:
    //  minRefused  smallest body that was refused. A body this big is never
    //              sent again (until a reset).
    //  maxAccepted largest body that went through.
    // After a 413 the budget halves. After successes it grows 25% at a time,
    // but only up to the midpoint between maxAccepted and minRefused, so each
    // refusal at least halves the unknown range; once the range is within 10%
    // the budget stays at maxAccepted and no more probing happens. Resets when
    // an oversized event is dropped, and when the worker starts (this state is
    // in memory only).
    let budget = BODY_BUDGET_BYTES;
    let minRefused = Infinity;
    let maxAccepted = 0;

    function resetBudget() {
      budget = BODY_BUDGET_BYTES;
      minRefused = Infinity;
      maxAccepted = 0;
    }

    function onRefused(bytes, count) {
      minRefused = Math.min(minRefused, bytes);
      if (count > 1) budget = Math.max(1, Math.min(budget, Math.floor(bytes / 2)));
    }

    function onAccepted(bytes) {
      maxAccepted = Math.max(maxAccepted, bytes);
      if (minRefused === Infinity) {
        budget = BODY_BUDGET_BYTES;
      } else if (minRefused - maxAccepted <= minRefused * 0.1) {
        budget = maxAccepted;
      } else {
        const midpoint = Math.floor((maxAccepted + minRefused) / 2);
        budget = Math.min(midpoint, Math.ceil(budget * 1.25), minRefused - 1);
      }
    }

    // Longest run of queued events, in order, whose exact request body fits
    // the budget. The first event is always taken (it may be too big alone).
    function takeBatch(queue, sessionId, defaultSession) {
      const envelope = utf8Length(buildSyncBody(sessionId, []));
      const batch = [];
      let bytes = envelope;
      for (const e of queue) {
        if ((e.session_id || defaultSession) !== sessionId) break;
        const own = utf8Length(JSON.stringify(e)) + (batch.length ? 1 : 0);
        if (batch.length && (batch.length === BATCH_SIZE || bytes + own > Math.min(budget, minRefused - 1))) break;
        batch.push(e);
        bytes += own;
      }
      return { batch, bytes };
    }

    function enqueueWrite(fn) {
      const result = writeChain.then(fn);
      writeChain = result.catch(() => {}); // keep the chain alive after a failure
      return result;
    }

    async function setState(state, extra) {
      if (state === lastState && !extra) return;
      lastState = state;
      await deps.setStorage({
        lastSyncStatus: state,
        ...(state === "success" ? { lastSyncTime: now(), lastSyncError: null } : {}),
        ...(extra || {}),
      });
    }

    // Append one event. Serialized with uploads' queue removal.
    function appendEvent(event, extraStorage) {
      return enqueueWrite(async () => {
        const { eventQueue } = await deps.getStorage(["eventQueue"]);
        const queue = Array.isArray(eventQueue) ? eventQueue : [];
        if (!queue.some((e) => e.idempotency_key === event.idempotency_key)) {
          queue.push(event);
        }
        if (queue.length > MAX_QUEUE_SIZE) {
          queue.splice(0, queue.length - MAX_QUEUE_SIZE);
        }
        await deps.setStorage({ ...(extraStorage || {}), eventQueue: queue });
      });
    }

    function removeSent(keys) {
      return enqueueWrite(async () => {
        const { eventQueue } = await deps.getStorage(["eventQueue"]);
        const queue = Array.isArray(eventQueue) ? eventQueue : [];
        await deps.setStorage({
          eventQueue: queue.filter((e) => !keys.has(e.idempotency_key)),
        });
      });
    }

    // Upload queued events in batches. Resolves to what should happen next:
    //  "idle"    queue is empty
    //  "more"    healthy, but more batches remain
    //  "retry"   failed; try again with backoff
    //  "blocked" cannot sync right now (signed out, pending approval, no shift)
    async function flush() {
      for (let batchNo = 0; batchNo < MAX_BATCHES_PER_RUN; batchNo++) {
        const s = await deps.getStorage(["eventQueue", "sessionId", "approvalStatus"]);
        const queue = Array.isArray(s.eventQueue) ? s.eventQueue : [];
        if (queue.length === 0) {
          failures = 0;
          await setState("success");
          return "idle";
        }
        // Each event remembers the shift it was recorded in, so a late upload
        // (offline, or after clock out) still lands on the right shift.
        const batchSession = queue[0].session_id || s.sessionId;
        if (!batchSession || s.approvalStatus !== "approved") {
          await setState("queued");
          return "blocked";
        }

        await setState("syncing");
        const { batch, bytes } = takeBatch(queue, batchSession, s.sessionId);

        // One event that cannot fit the server's limit (or a size it already
        // refused) is dropped without asking again; the events after it go on.
        if (batch.length === 1 && (bytes > SERVER_BODY_LIMIT_BYTES || bytes >= minRefused)) {
          await removeSent(new Set([batch[0].idempotency_key]));
          resetBudget();
          continue;
        }
        let result;
        try {
          result = await deps.send(batchSession, batch);
        } catch {
          result = { ok: false, kind: "offline" };
        }

        if (!result.ok && result.kind === "too_large") {
          // Not a failure to back off from: shrink the request, or, for one
          // event that is too big by itself, drop only that event.
          onRefused(bytes, batch.length);
          if (batch.length === 1) {
            await removeSent(new Set([batch[0].idempotency_key]));
            resetBudget(); // the culprit is gone
          }
          continue;
        }

        if (!result.ok) {
          if (result.kind === "auth") {
            await setState("queued", { lastSyncError: result.detail || null });
            return "blocked";
          }
          failures++;
          await setState(result.kind === "offline" ? "offline" : "error", {
            // Keep the server's real answer for diagnosis (status + message).
            lastSyncError:
              result.detail ||
              (result.kind === "offline" ? "Offline" : "Server unavailable"),
          });
          return "retry";
        }

        await removeSent(new Set(batch.map((e) => e.idempotency_key)));
        failures = 0;
        onAccepted(bytes);
      }
      return "more";
    }

    function run() {
      timer = null;
      if (inflight) {
        rerun = true;
        return inflight;
      }
      lastRunAt = now();
      inflight = flush()
        .catch(() => "retry")
        .then((outcome) => {
          inflight = null;
          if (outcome === "retry") {
            failures = Math.max(1, failures);
            schedule();
          } else if (outcome === "more" || rerun) {
            schedule();
          }
          rerun = false;
          return outcome;
        });
      return inflight;
    }

    // Ask for a sync soon. Many calls collapse into one timer. Runs are at
    // least 2s apart, and while uploads are failing the backoff applies so an
    // offline browser does not hammer the network.
    function schedule() {
      if (inflight) {
        rerun = true;
        return;
      }
      if (timer !== null) return;
      const spacing = Math.max(0, lastRunAt + SYNC_MIN_INTERVAL_MS - now());
      const delay =
        failures > 0 ? Math.max(spacing, backoffDelay(failures)) : spacing;
      timer = setTimer(run, delay);
    }

    // The network came back or the worker woke up: forget the backoff.
    function wake() {
      failures = 0;
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      schedule();
    }

    // Drain right now (used before clock out). Waits for any upload in flight.
    async function drain() {
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      if (inflight) await inflight;
      return run();
    }

    return {
      appendEvent,
      schedule,
      wake,
      drain,
      // exposed for tests
      _state: () => ({ failures, scheduled: timer !== null, inflight: inflight !== null }),
    };
  }

  const OPEN = ["active", "paused"];

  /**
   * Should `incoming` attendance replace `held`? Same rule as the dashboard
   * (src/lib/attendance/freshness.ts). The revision is a per-user counter that
   * only goes up across shifts and through "no shift", so a slow older answer
   * can never undo a newer one. No revision (older server) means accept.
   */
  function isNewerAttendance(held, incoming) {
    if (!incoming) return false;
    if (!held || typeof held.revision !== "number") return true;
    if (typeof incoming.revision !== "number") return true;
    if (incoming.revision !== held.revision) return incoming.revision > held.revision;
    return Date.parse(incoming.asOf) >= Date.parse(held.asOf);
  }

  /**
   * Decide how the extension's stored shift must change to match the server's
   * open shift (null when none). Returns a storage patch, or null if in sync.
   */
  function planSessionState(local, server) {
    if (!server) {
      if (local.sessionId || OPEN.includes(local.sessionStatus)) {
        return { sessionStatus: "offline", sessionId: null, sessionStartedAt: null };
      }
      return null;
    }
    const status = server.status === "paused" ? "paused" : "active";
    if (
      local.sessionId === server.sessionId &&
      local.sessionStatus === status &&
      local.organizationId === server.organizationId &&
      local.sessionStartedAt === server.startedAt
    ) {
      return null;
    }
    return {
      sessionId: server.sessionId,
      organizationId: server.organizationId,
      sessionStartedAt: server.startedAt,
      sessionStatus: status,
    };
  }

  /**
   * Follows the server's open shift, so a clock in/out/break done on the web
   * dashboard reaches the extension. deps.fetchCurrent() resolves to
   * { ok: true, session } | { ok: false, kind: "auth" | "offline" | "error" }.
   * Resolves to { changed, startedTracking }.
   */
  function createSessionReconciler(deps) {
    const KEYS = [
      "sessionId", "sessionStatus", "organizationId", "sessionStartedAt",
      "attendanceRevision", "attendanceAsOf",
    ];
    const heldAttendance = (st) =>
      typeof st.attendanceRevision === "number"
        ? { revision: st.attendanceRevision, asOf: st.attendanceAsOf }
        : null;
    return async function reconcile() {
      const before = await deps.getStorage(KEYS);
      const result = await deps.fetchCurrent();
      if (!result.ok) return { changed: false, startedTracking: false, result };

      // The popup may have clocked in/out while we were waiting. Its newer
      // state wins over this (older) answer.
      const after = await deps.getStorage(KEYS);
      if (after.sessionId !== before.sessionId) {
        return { changed: false, startedTracking: false, result };
      }

      // An answer older than one already applied (a slow request that lost a
      // race with a newer one) must not undo it.
      const incoming = result.attendance;
      if (incoming && !isNewerAttendance(heldAttendance(after), incoming)) {
        return { changed: false, startedTracking: false, stale: true, result };
      }
      const patch = planSessionState(after, result.session);
      const stamp = incoming && typeof incoming.revision === "number"
        ? { attendanceRevision: incoming.revision, attendanceAsOf: incoming.asOf }
        : null;
      if (!patch) {
        if (stamp) await deps.setStorage(stamp);
        return { changed: false, startedTracking: false, result };
      }
      await deps.setStorage(stamp ? { ...patch, ...stamp } : patch);
      return {
        changed: true,
        startedTracking:
          patch.sessionStatus === "active" && after.sessionStatus !== "active",
        result,
      };
    };
  }

  function ago(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 10) return "just now";
    if (s < 60) return s + "s ago";
    const m = Math.round(s / 60);
    return m < 60 ? m + "m ago" : Math.round(m / 60) + "h ago";
  }

  /**
   * Plain-language footer for the popup. An empty queue only means "nothing
   * waiting to upload", so the text first says whether anything is being
   * monitored at all. Returns { text, detail, state: ok | busy | warn | idle }.
   */
  function describeMonitoring(s) {
    const queued = s.queueLength || 0;
    const waiting = queued ? queued + " waiting to send" : "";
    // Shown after the label "Monitoring:". Whether you are clocked in is a
    // separate fact (the "Shift" badge), set only by the server.
    if (!s.signedIn) {
      return { text: "Off", detail: "Connect your account", state: "warn" };
    }
    if (s.approvalStatus !== "approved") {
      return { text: "Off", detail: "Waiting for approval", state: "warn" };
    }
    if (s.sessionStatus === "paused") {
      return { text: "Paused", detail: "On break" + (waiting ? " \u00b7 " + waiting : ""), state: "idle" };
    }
    if (s.sessionStatus !== "active") {
      return {
        text: "Off",
        detail: "No active shift" + (waiting ? " \u00b7 " + waiting : ""),
        state: "idle",
      };
    }
    const last = s.lastCaptureTime
      ? "Last activity " + ago((s.now || Date.now()) - s.lastCaptureTime)
      : "Waiting for first activity";
    if (s.online === false || s.lastSyncStatus === "offline") {
      return { text: "Active, offline", detail: waiting || last, state: "warn" };
    }
    if (s.lastSyncStatus === "queued" && s.lastSyncError) {
      return { text: "Sign in again", detail: waiting || last, state: "warn" };
    }
    if (s.lastSyncStatus === "error") {
      return { text: "Active, retrying", detail: waiting || last, state: "warn" };
    }
    if (s.lastSyncStatus === "syncing" || queued) {
      return { text: "Active, syncing\u2026", detail: last, state: "busy" };
    }
    return { text: "Active", detail: last + " \u00b7 all synced", state: "ok" };
  }

  const api = {
    isNewerAttendance,
    describeMonitoring,
    planSessionState,
    createSessionReconciler, createSyncEngine, buildSyncBody, BODY_BUDGET_BYTES, SERVER_BODY_LIMIT_BYTES, SYNC_MIN_INTERVAL_MS, BATCH_SIZE, MAX_QUEUE_SIZE, backoffDelay };
  root.TrackMeSync = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
