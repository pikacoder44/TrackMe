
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
  const MAX_BATCHES_PER_RUN = 10;
  const MAX_BACKOFF_MS = 60000;
  const MAX_QUEUE_SIZE = 1000;

  function backoffDelay(failures) {
    return Math.min(MAX_BACKOFF_MS, SYNC_MIN_INTERVAL_MS * 2 ** Math.max(0, failures - 1));
  }

  /**
   * deps:
   *  getStorage(keys) / setStorage(items)  chrome.storage.local wrappers
   *  send(sessionId, batch) -> { ok: true } | { ok: false, kind }
   *      kind: "auth" (not allowed, wait for approval/sign-in),
   *            "offline" (network down) or "retry" (server error).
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
        if (!s.sessionId || s.approvalStatus !== "approved") {
          await setState("queued");
          return "blocked";
        }

        await setState("syncing");
        const batch = queue.slice(0, BATCH_SIZE);
        let result;
        try {
          result = await deps.send(s.sessionId, batch);
        } catch {
          result = { ok: false, kind: "offline" };
        }

        if (!result.ok) {
          if (result.kind === "auth") {
            await setState("queued");
            return "blocked";
          }
          failures++;
          await setState(result.kind === "offline" ? "offline" : "error", {
            lastSyncError: result.kind === "offline" ? "Offline" : "Server unavailable",
          });
          return "retry";
        }

        await removeSent(new Set(batch.map((e) => e.idempotency_key)));
        failures = 0;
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

  const api = { createSyncEngine, SYNC_MIN_INTERVAL_MS, BATCH_SIZE, MAX_QUEUE_SIZE, backoffDelay };
  root.TrackMeSync = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
