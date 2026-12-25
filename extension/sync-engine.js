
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
 *  - One owner per event: it carries the account it was recorded under and is
 *    only ever uploaded with that account's token. Someone else's events wait
 *    for them to connect again, until the server would refuse them as too old.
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
  // The server refuses events more than a day old, so older ones are only a
  // page title left behind in the browser.
  const MAX_EVENT_AGE_MS = 24 * 60 * 60 * 1000;

  /**
   * A tab title with any page address cut down to its host name. Chrome titles a
   * page that has no title with the address itself; the address must not leave the
   * browser. The server has the same rule (src/lib/page-title.ts); same test cases.
   */
  function scrubTitle(title) {
    const host = (address) => {
      try {
        return new URL(address).hostname || "Local file";
      } catch {
        return "Web page";
      }
    };
    const text = String(title || "").trim();
    if (/^(data|blob|javascript):/i.test(text)) return "Web page";
    const cut = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, host);
    // Chrome drops the scheme: the whole title is then "host/path", with no spaces.
    const bare = /^((?:[a-z0-9-]+\.)+[a-z]{2,}|localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d+)?[/?#]\S*$/i.exec(cut);
    return bare ? bare[1] : cut;
  }

  /** The claims inside an access token, or null. Read, not verified: the server does that. */
  function tokenClaims(accessToken) {
    try {
      const part = String(accessToken || "").split(".")[1];
      return part ? JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) : null;
    } catch {
      return null;
    }
  }

  /** The account a request with this token acts as, or null when there is none. */
  function tokenUserId(accessToken) {
    const claims = tokenClaims(accessToken);
    return claims && typeof claims.sub === "string" && claims.sub ? claims.sub : null;
  }

  /** Queued events that may be sent with this token: only the account's own. */
  function ownEvents(queue, accessToken) {
    const userId = tokenUserId(accessToken);
    return userId && Array.isArray(queue)
      ? queue.filter((e) => e.user_id === userId && e.session_id)
      : [];
  }

  /** Stored facts about one person's shift. Never carried over to another account. */
  const NO_SHIFT = {
    shiftUserId: null, // whose shift the fields below describe
    sessionId: null,
    sessionStatus: "offline",
    sessionStartedAt: null,
    attendanceRevision: null,
    attendanceAsOf: null,
    lastActiveTab: null,
    lastCaptureTime: null,
  };

  const utf8Length = (text) => new TextEncoder().encode(text).length;

  /** The exact request body for one upload. Used by the sender and by batching. */
  function buildSyncBody(sessionId, events) {
    // sent_at lets the server cancel out a wrong clock on this computer.
    return JSON.stringify({ session_id: sessionId, sent_at: new Date().toISOString(), events });
  }

  function backoffDelay(failures) {
    return Math.min(MAX_BACKOFF_MS, SYNC_MIN_INTERVAL_MS * 2 ** Math.max(0, failures - 1));
  }

  /**
   * deps:
   *  getStorage(keys) / setStorage(items)  chrome.storage.local wrappers
   *  send(sessionId, batch, userId) -> { ok: true } | { ok: false, kind }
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
    function takeBatch(queue, sessionId) {
      const envelope = utf8Length(buildSyncBody(sessionId, []));
      const batch = [];
      let bytes = envelope;
      for (const e of queue) {
        if (e.session_id !== sessionId) break;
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

    function dropExpired() {
      return enqueueWrite(async () => {
        const { eventQueue } = await deps.getStorage(["eventQueue"]);
        const queue = Array.isArray(eventQueue) ? eventQueue : [];
        const kept = queue.filter((e) => !(now() - Date.parse(e.timestamp) > MAX_EVENT_AGE_MS));
        if (kept.length < queue.length) await deps.setStorage({ eventQueue: kept });
      });
    }

    /**
     * Builds before 1.1.0 queued events without an owner. The server has just said
     * that `sessionId` is this account's open shift, so events of that shift are its
     * own. Nobody can tell whose the others are: they are removed, never guessed.
     */
    function claimUnowned(userId, sessionId) {
      return enqueueWrite(async () => {
        const { eventQueue } = await deps.getStorage(["eventQueue"]);
        const queue = Array.isArray(eventQueue) ? eventQueue : [];
        if (!userId || queue.every((e) => e.user_id)) return;
        await deps.setStorage({
          eventQueue: queue
            .filter((e) => e.user_id || (sessionId && e.session_id === sessionId))
            .map((e) => (e.user_id ? e : { ...e, user_id: userId })),
        });
      });
    }

    // Upload queued events in batches. Resolves to what should happen next:
    //  "idle"    queue is empty
    //  "more"    healthy, but more batches remain
    //  "retry"   failed; try again with backoff
    //  "blocked" cannot sync right now (signed out, pending approval, no shift)
    async function flush() {
      await dropExpired();
      for (let batchNo = 0; batchNo < MAX_BATCHES_PER_RUN; batchNo++) {
        const s = await deps.getStorage(["eventQueue", "authToken", "approvalStatus"]);
        const userId = tokenUserId(s.authToken);
        const queue = ownEvents(s.eventQueue, s.authToken);
        if (userId && queue.length === 0) {
          failures = 0;
          await setState("success");
          return "idle";
        }
        // Each event remembers the shift it was recorded in, so a late upload
        // (offline, or after clock out) still lands on the right shift.
        if (!userId || s.approvalStatus !== "approved") {
          await setState("queued");
          return "blocked";
        }
        const batchSession = queue[0].session_id;

        await setState("syncing");
        const { batch, bytes } = takeBatch(queue, batchSession);

        // One event that cannot fit the server's limit (or a size it already
        // refused) is dropped without asking again; the events after it go on.
        if (batch.length === 1 && (bytes > SERVER_BODY_LIMIT_BYTES || bytes >= minRefused)) {
          await removeSent(new Set([batch[0].idempotency_key]));
          resetBudget();
          continue;
        }
        let result;
        try {
          result = await deps.send(batchSession, batch, userId);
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
      claimUnowned,
      schedule,
      wake,
      drain,
      // exposed for tests
      _state: () => ({ failures, scheduled: timer !== null, inflight: inflight !== null }),
    };
  }

  // ---- Account connection: tokens, refresh and verification ---------------
  // One place owns the Supabase session tokens kept in storage. The popup never
  // refreshes on its own; it asks the background worker, which uses this.
  const REFRESH_AHEAD_MS = 5 * 60 * 1000;

  /**
   * When the access token expires, in ms since epoch, or null when unknown.
   * `tokenExpiresAt` is Supabase's `expires_at` (seconds); a malformed value
   * falls back to the token's own `exp` claim.
   */
  function tokenExpiryMs(tokenExpiresAt, accessToken) {
    const n = Number(tokenExpiresAt);
    if (tokenExpiresAt !== null && tokenExpiresAt !== "" && Number.isFinite(n) && n > 0) {
      return n < 1e11 ? n * 1000 : n;
    }
    const exp = Number((tokenClaims(accessToken) || {}).exp);
    return Number.isFinite(exp) && exp > 0 ? exp * 1000 : null;
  }

  /**
   * deps: getStorage, setStorage, fetch(url, init), defaultServerUrl, now().
   *
   * refresh() results: { ok: true } | { ok: false, kind }
   *   kind "none"       no refresh token is stored
   *   kind "invalid"    the server said the refresh token is dead (HTTP 401):
   *                     the only case that clears credentials
   *   kind "transient"  offline, 5xx, rate limit, unreadable answer: nothing
   *                     is changed, try again later
   */
  function createAuthManager(deps) {
    const now = deps.now || Date.now;
    let inflight = null;

    const baseUrl = async () =>
      (await deps.getStorage(["serverUrl"])).serverUrl || deps.defaultServerUrl;

    // The connection and its name only. Queued events keep their owner, and shift
    // data is stamped with its account, so the same person can carry on.
    async function clearCredentials() {
      await deps.setStorage({
        authToken: "",
        refreshToken: "",
        tokenExpiresAt: null,
        approvalStatus: "unknown",
        userProfile: null,
        organizationName: null,
      });
    }

    async function refreshOnce() {
      const { refreshToken: sent } = await deps.getStorage(["refreshToken"]);
      if (!sent) return { ok: false, kind: "none" };
      let res;
      try {
        res = await deps.fetch(`${await baseUrl()}/api/v1/extension/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken: sent }),
        });
      } catch {
        return { ok: false, kind: "transient" };
      }
      // Read the whole answer before the check below: nothing slow may come between
      // the check and the write, or this could replace another person's connection.
      const data = res.ok ? await res.json().catch(() => null) : null;
      // Whatever happened, only act if the stored token is still the one that
      // was sent. A re-pair, or a rotation by another caller, wins.
      const { refreshToken: current } = await deps.getStorage(["refreshToken"]);
      if (current !== sent) return { ok: true, superseded: true };

      if (res.status === 401) {
        await clearCredentials();
        return { ok: false, kind: "invalid" };
      }
      if (!res.ok) return { ok: false, kind: "transient" };
      if (!data || typeof data.accessToken !== "string" || typeof data.refreshToken !== "string") {
        return { ok: false, kind: "transient" };
      }
      await deps.setStorage({
        authToken: data.accessToken,
        refreshToken: data.refreshToken,
        tokenExpiresAt: Number.isFinite(Number(data.expiresAt)) ? Number(data.expiresAt) : null,
      });
      return { ok: true };
    }

    // Single flight: callers that arrive while a refresh runs share its result.
    // The worker can be suspended, so this is only an optimisation; the check
    // against the stored token above is what keeps a stale token from winning.
    function refresh() {
      if (!inflight) {
        inflight = refreshOnce().finally(() => {
          inflight = null;
        });
      }
      return inflight;
    }

    // Refresh before the access token runs out, so no request has to fail first.
    async function ensureFresh() {
      const s = await deps.getStorage(["authToken", "refreshToken", "tokenExpiresAt"]);
      if (!s.authToken || !s.refreshToken) return { ok: true, refreshed: false };
      const expiry = tokenExpiryMs(s.tokenExpiresAt, s.authToken);
      if (expiry === null || expiry - now() > REFRESH_AHEAD_MS) {
        return { ok: true, refreshed: false };
      }
      return refresh();
    }

    /**
     * fetch with the stored bearer token. Refreshes first when it is about to
     * expire, and once more on a 401. Throws when the answer is unknown because
     * the refresh could not run (callers treat that like being offline).
     *
     * With `userId`, the request goes out only with that account's token. This is
     * checked on the very token put in the header, on every attempt, because another
     * person may connect while this waits. Then it throws with `accountChanged`.
     */
    async function authedFetch(path, options = {}, serverUrl, userId) {
      const base = serverUrl || (await baseUrl());
      await ensureFresh();
      let used = "";
      const send = async () => {
        const { authToken } = await deps.getStorage(["authToken"]);
        if (userId !== undefined && (!userId || tokenUserId(authToken) !== userId)) {
          throw Object.assign(new Error("Another account is connected"), { accountChanged: true });
        }
        used = authToken || "";
        const headers = { "Content-Type": "application/json" };
        if (authToken) headers["Authorization"] = `Bearer ${authToken}`;
        return deps.fetch(`${base}${path}`, { ...options, headers });
      };
      const res = await send();
      if (res.status !== 401) return res;
      // Another caller may have refreshed while this request was in flight:
      // then just retry with the newer token instead of rotating again.
      const { authToken: latest } = await deps.getStorage(["authToken"]);
      if (latest && latest !== used) return send();
      const r = await refresh();
      if (r.ok) return send();
      if (r.kind === "transient") throw new Error("Could not refresh the sign-in right now");
      return res;
    }

    /**
     * Ask the server who this connection is and store the answer.
     * Resolves to { status: "unauthenticated" } only when the connection is
     * genuinely gone; { status: null } when it could not be checked.
     */
    async function verifyAccount() {
      const unauthenticated = { status: "unauthenticated" };
      const held = await deps.getStorage(["authToken", "refreshToken"]);
      if (!held.authToken && !held.refreshToken) return unauthenticated;

      const readStatus = async () => {
        const res = await authedFetch("/api/v1/auth/status");
        if (res.status === 401) return { res, data: null };
        if (!res.ok) return { res, data: null };
        return { res, data: await res.json() };
      };

      try {
        let { res, data } = await readStatus();

        if (res.status === 401 || (data && data.authenticated === false)) {
          // The token was refused (or the server did not know it). Try to get a
          // new one before deciding anything.
          const { refreshToken } = await deps.getStorage(["refreshToken"]);
          if (!refreshToken) {
            await clearCredentials();
            return unauthenticated;
          }
          const r = await refresh();
          if (!r.ok) {
            return r.kind === "invalid" ? unauthenticated : { status: null };
          }
          ({ res, data } = await readStatus());
          // A brand-new token that is still refused is not proof the
          // connection is gone: keep it and say we could not check.
          if (!data || data.authenticated === false) return { status: null };
        }

        if (!res.ok || !data) return { status: null };
        // The person may have signed out, or someone else connected, meanwhile.
        const current = await deps.getStorage(["authToken", "shiftUserId"]);
        const nowUser = tokenUserId(current.authToken);
        if (!current.authToken || (nowUser && nowUser !== data.userId)) return { status: null };
        await deps.setStorage({
          // A shift left behind by another account ends here.
          ...(current.shiftUserId === data.userId ? {} : NO_SHIFT),
          approvalStatus: data.status || "unknown",
          organizationId: data.canTrack ? data.organizationId : null,
          organizationName: data.organizationName || null,
          userProfile: {
            id: data.userId,
            email: data.email,
            fullName: data.fullName,
            username: data.username,
            role: data.role,
          },
          lastStatusCheck: now(),
        });
        return { status: data.status, canTrack: data.canTrack === true };
      } catch {
        return { status: null }; // offline or unreadable: keep what we have
      }
    }

    return { refresh, ensureFresh, authedFetch, verifyAccount, clearCredentials };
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
   * dashboard reaches the extension. The stored shift is stamped with its account
   * (shiftUserId); one that belongs to someone else counts as no shift, and an answer
   * is dropped when the account changed while waiting. deps.fetchCurrent(userId) resolves to
   * { ok: true, session } | { ok: false, kind: "auth" | "offline" | "error" }.
   * Resolves to { changed, startedTracking }.
   */
  function createSessionReconciler(deps) {
    const KEYS = [
      "sessionId", "sessionStatus", "organizationId", "sessionStartedAt",
      "attendanceRevision", "attendanceAsOf", "shiftUserId", "authToken",
    ];
    const heldAttendance = (st) =>
      typeof st.attendanceRevision === "number"
        ? { revision: st.attendanceRevision, asOf: st.attendanceAsOf }
        : null;
    return async function reconcile() {
      const before = await deps.getStorage(KEYS);
      const userId = tokenUserId(before.authToken);
      const result = await deps.fetchCurrent(userId);
      if (!result.ok) return { changed: false, startedTracking: false, result };

      // The popup may have clocked in/out while we were waiting. Its newer
      // state wins over this (older) answer.
      const stored = await deps.getStorage(KEYS);
      if (tokenUserId(stored.authToken) !== userId) {
        return { changed: false, startedTracking: false, result: { ok: false, kind: "auth" } };
      }
      const same = (stored.shiftUserId || null) === userId;
      const after = same ? stored : { sessionId: before.sessionId };
      if (after.sessionId !== before.sessionId) {
        return { changed: false, startedTracking: false, result };
      }

      // An answer older than one already applied (a slow request that lost a
      // race with a newer one) must not undo it.
      const incoming = result.attendance;
      if (incoming && !isNewerAttendance(heldAttendance(after), incoming)) {
        return { changed: false, startedTracking: false, stale: true, result };
      }
      const plan = planSessionState(same ? after : {}, result.session);
      const patch = same ? plan : { ...NO_SHIFT, ...plan, shiftUserId: userId };
      const stamp = incoming && typeof incoming.revision === "number"
        ? { attendanceRevision: incoming.revision, attendanceAsOf: incoming.asOf }
        : null;
      if (!patch) {
        if (stamp) await deps.setStorage(stamp);
        return { changed: false, startedTracking: false, result, userId };
      }
      await deps.setStorage(stamp ? { ...patch, ...stamp } : patch);
      return {
        changed: true,
        startedTracking:
          patch.sessionStatus === "active" && after.sessionStatus !== "active",
        result,
        userId,
      };
    };
  }

  /**
   * What to tell the member about the end of their scheduled shift, judged only
   * from the server's answer and the server's clock (asOf). The dashboard has the
   * same rule (src/lib/attendance/shift-notices.ts).
   */
  const ENDING_SOON_MS = 5 * 60 * 1000;
  function dueShiftNotice(state, nowMs) {
    if (!state) return null;
    const { session, autoClosed } = state;
    if (session && session.endsAt) {
      const left = Date.parse(session.endsAt) - nowMs;
      if (!(left > 0 && left <= ENDING_SOON_MS)) return null;
      const minutes = Math.ceil(left / 60000);
      return {
        key: `${session.sessionId}:${session.endsAt}:soon`,
        kind: "soon",
        text: `Your shift ends in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
      };
    }
    if (!session && autoClosed) {
      return {
        key: `${autoClosed.sessionId}:ended`,
        kind: "ended",
        text: "Your shift has ended. Your working time has been saved.",
      };
    }
    return null;
  }

  /**
   * Shows each shift notice at most once, however often the server is asked and
   * however often the worker restarts. Quiet while the member is looking at
   * TrackMe, which shows the notice itself. deps.show(notice) does the display.
   */
  function createShiftNotifier(deps) {
    const MAX_SEEN = 20;
    return async function notify(attendance) {
      const notice = dueShiftNotice(attendance, Date.parse(attendance && attendance.asOf));
      if (!notice) return null;
      const { shiftNoticesSeen } = await deps.getStorage(["shiftNoticesSeen"]);
      const seen = Array.isArray(shiftNoticesSeen) ? shiftNoticesSeen : [];
      if (seen.includes(notice.key)) return null;
      // Remembered first: a worker stopped half way must not repeat it.
      await deps.setStorage({ shiftNoticesSeen: [...seen, notice.key].slice(-MAX_SEEN) });
      if (await deps.isViewingTrackMe()) return null;
      await deps.show(notice);
      return notice;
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

  // ---- Browser sign-in (authorization code + PKCE) -------------------------
  // The popup closes as soon as the sign-in window opens, so this runs in the worker.
  // Nothing from the website is trusted: the redirect must match the address this
  // extension built, `state` must come back unchanged, and the code is useless without
  // the verifier that only exists here.
  function base64url(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  async function newPkcePair(cryptoApi) {
    const verifier = base64url(cryptoApi.getRandomValues(new Uint8Array(32)));
    const digest = await cryptoApi.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    return { verifier, challenge: base64url(new Uint8Array(digest)) };
  }

  /** Pure: what the website redirected back with, checked against what we sent. */
  function parseAuthorizeResult(resultUrl, expected) {
    let url;
    try {
      url = new URL(resultUrl);
    } catch {
      return { ok: false, reason: "failed" };
    }
    if (url.origin + url.pathname !== expected.redirectUri) return { ok: false, reason: "failed" };
    if (url.searchParams.get("state") !== expected.state) return { ok: false, reason: "failed" };
    const error = url.searchParams.get("error");
    if (error) return { ok: false, reason: error === "access_denied" ? "denied" : "failed" };
    const code = url.searchParams.get("code");
    return code ? { ok: true, code } : { ok: false, reason: "failed" };
  }

  function createBrowserConnector(deps) {
    let inflight = null;

    async function run() {
      const stored = await deps.getStorage(["serverUrl"]);
      const serverUrl = (stored.serverUrl || deps.defaultServerUrl).replace(/\/+$/, "");
      const { verifier, challenge } = await newPkcePair(deps.crypto);
      const state = base64url(deps.crypto.getRandomValues(new Uint8Array(16)));
      const redirectUri = deps.identity.getRedirectURL("trackme");
      const authorizeUrl =
        serverUrl + "/extension/authorize?" +
        new URLSearchParams({
          response_type: "code",
          code_challenge_method: "S256",
          code_challenge: challenge,
          redirect_uri: redirectUri,
          state,
        });

      let resultUrl;
      try {
        resultUrl = await deps.identity.launchWebAuthFlow({ url: authorizeUrl, interactive: true });
      } catch {
        return { ok: false, reason: "cancelled" };
      }
      const result = parseAuthorizeResult(resultUrl, { redirectUri, state });
      if (!result.ok) return result;

      let res;
      try {
        res = await deps.fetch(serverUrl + "/api/v1/extension/authorize/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: result.code, codeVerifier: verifier, redirectUri }),
        });
      } catch {
        return { ok: false, reason: "network" };
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.accessToken || !data.refreshToken) {
        return { ok: false, reason: "failed", error: typeof data.error === "string" ? data.error : undefined };
      }
      // Replace the old connection only now that a new one is in hand.
      await deps.setStorage({
        authToken: data.accessToken,
        refreshToken: data.refreshToken,
        tokenExpiresAt: data.expiresAt || null,
      });
      return { ok: true };
    }

    // One sign-in at a time: a second click joins the first instead of opening another window.
    function connect() {
      if (!inflight) inflight = run().finally(() => { inflight = null; });
      return inflight;
    }
    return { connect };
  }

  // ---- Automatic connection from the signed-in website ----------------------
  // The TrackMe page says who is signed in (bridge.js forwards it). The extension answers with
  // its state and, when it needs a session, a PKCE challenge. The page fetches a one-time code
  // for that challenge; only this worker holds the verifier that can trade it in.
  const GRANT_RETRY_MS = 30 * 1000;
  const GRANT_RETRY_MAX_MS = 10 * 60 * 1000;
  const GRANT_VERIFIER_MS = 4 * 60 * 1000;

  /** Is this message from the top frame of a page of the configured server? */
  function isServerPage(sender, runtimeId, serverUrl) {
    if (!sender || sender.id !== runtimeId || !sender.tab || sender.frameId) return false;
    try {
      return new URL(sender.url).origin === new URL(serverUrl).origin;
    } catch {
      return false;
    }
  }

  /** Everything forgotten when a connection ends. Unsent events keep their owner and stay. */
  const DISCONNECTED = {
    ...NO_SHIFT,
    authToken: "",
    refreshToken: "",
    tokenExpiresAt: null,
    userProfile: null,
    organizationId: null,
    organizationName: null,
    approvalStatus: "unknown",
  };

  /** Ends one session on the server, and with `deviceKey` removes this browser. True when it did. */
  async function revokeSession(fetchFn, serverUrl, token, deviceKey) {
    if (!token) return false;
    try {
      const res = await fetchFn(serverUrl.replace(/\/+$/, "") + "/api/v1/extension/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(deviceKey ? { deviceKey } : {}),
        keepalive: true, // the popup may close at once
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Disconnect. The key that lets this browser connect by itself is destroyed here first, so it
   * holds even when the server cannot be told. Returns the key, for telling the server.
   */
  async function forgetDevice(storage, userId) {
    const { deviceKeys } = await storage.getStorage(["deviceKeys"]);
    const { [userId]: key, ...others } = deviceKeys || {};
    await storage.setStorage({ deviceKeys: others, webGrant: null, webLinkedUser: null });
    return key || null;
  }

  // ---- Where secrets are kept -----------------------------------------------
  // Content scripts can read chrome.storage.local (Firefox cannot switch that off). Tokens, the
  // device key, the PKCE verifier and the server address therefore live in the extension's own
  // IndexedDB, which a content script cannot open. storage.local holds only stand-ins: the
  // account id and expiry without a signature, and the word "stored".
  const SECRET_KEYS = ["authToken", "refreshToken", "deviceKeys", "webGrant", "serverUrl"];
  const STORED = "stored";

  function standIn(key, value) {
    if (key === "serverUrl") return value; // not secret; kept here so content cannot change it
    if (key === "deviceKeys" || key === "webGrant") return null;
    if (!value) return value;
    if (key === "refreshToken") return STORED;
    const claims = tokenClaims(value) || {};
    return "h." + base64url(new TextEncoder().encode(JSON.stringify({ sub: claims.sub, exp: claims.exp }))) + ".";
  }

  const isStandIn = (value) => value === STORED || (typeof value === "string" && /^h\.[^.]*\.$/.test(value));

  /** get(keys) / set(items) with the same shape as chrome.storage.local. */
  function createVault(deps = {}) {
    const local = deps.local || {
      get: (keys) => new Promise((resolve) => root.chrome.storage.local.get(keys, (v) => resolve(v || {}))),
      set: (items) => Promise.resolve(root.chrome.storage.local.set(items)),
    };
    const idb = "indexedDB" in deps ? deps.indexedDB : root.indexedDB;
    // Every extension page and worker has IndexedDB. Only the unit test environments do not.
    if (!idb) return local;

    const done = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    let opening = null;
    function database() {
      if (!opening) {
        const request = idb.open("trackme-vault", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("kv");
        opening = done(request).catch((err) => {
          opening = null;
          throw err;
        });
      }
      return opening;
    }
    async function read(keys) {
      const store = (await database()).transaction("kv").objectStore("kv");
      const values = await Promise.all(keys.map((k) => done(store.get(k))));
      return Object.fromEntries(keys.map((k, i) => [k, values[i]]).filter(([, v]) => v !== undefined));
    }
    async function write(items) {
      const tx = (await database()).transaction("kv", "readwrite");
      for (const [key, value] of Object.entries(items)) tx.objectStore("kv").put(value, key);
      await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    }
    async function setBoth(items) {
      const secret = Object.entries(items).filter(([k]) => SECRET_KEYS.includes(k));
      if (secret.length) await write(Object.fromEntries(secret));
      await local.set({ ...items, ...Object.fromEntries(secret.map(([k, v]) => [k, standIn(k, v)])) });
    }

    // Once: move what an older version left in storage.local. After that it is never read back.
    let ready = null;
    function migrate() {
      if (!ready) {
        ready = (async () => {
          if ((await read(["migrated"])).migrated) return;
          const old = await local.get(["authToken", "refreshToken", "serverUrl"]);
          const moved = Object.entries(old).filter(([, v]) => v && !isStandIn(v));
          await setBoth(Object.fromEntries(moved));
          await write({ migrated: true });
        })().catch((err) => {
          ready = null;
          throw err;
        });
      }
      return ready;
    }

    return {
      async get(keys) {
        await migrate();
        const items = await local.get(keys);
        const secret = keys.filter((k) => SECRET_KEYS.includes(k));
        for (const key of secret) delete items[key];
        return { ...items, ...(await read(secret)) };
      },
      async set(items) {
        await migrate();
        await setBoth(items);
      },
    };
  }

  /**
   * deps: getStorage, setStorage, fetch, crypto, defaultServerUrl, verifyAccount(),
   * onConnected() (looks at the open shift), now().
   * handle(message) resolves to { state, challenge? }. States: off, connecting, connected,
   * waiting (connected but not allowed to track), reconnecting, auth_required,
   * consent_required (this browser needs the person's click), ineligible.
   */
  function createWebLink(deps) {
    const now = deps.now || Date.now;
    let chain = Promise.resolve();

    async function confirmed(status) {
      if (status === null) return { state: "reconnecting" };
      await deps.onConnected();
      return { state: status === "approved" ? "connected" : "waiting" };
    }

    async function backOff(userId) {
      const { webFailures } = await deps.getStorage(["webFailures"]);
      const failures = (webFailures || 0) + 1;
      await deps.setStorage({
        webFailures: failures,
        webRetry: { userId, at: now() + Math.min(GRANT_RETRY_MAX_MS, GRANT_RETRY_MS * 2 ** (failures - 1)) },
      });
    }

    const reset = { webGrant: null, webRetry: null, webFailures: 0 };

    const serverOf = (s) => (s.serverUrl || deps.defaultServerUrl).replace(/\/+$/, "");

    async function drop(s) {
      await deps.setStorage({ ...DISCONNECTED, webLinkedUser: null });
      await revokeSession(deps.fetch, serverOf(s), s.authToken, false);
    }

    async function session(web) {
      const s = await deps.getStorage([
        "authToken", "webLinkedUser", "webGrant", "webRetry", "webFailures", "serverUrl", "deviceKeys",
      ]);
      const held = tokenUserId(s.authToken);
      if (!web.userId) {
        await deps.setStorage(reset);
        if (!held) return { state: "off" };
        // Connected by the website: signing out there ends it. Connected by hand: ask the server.
        if (s.webLinkedUser === held) await drop(s);
        else await deps.verifyAccount();
        return { state: "off" };
      }
      // Someone else is using TrackMe in this browser: stop recording for the old account at once.
      if (held && held !== web.userId) await drop(s);
      if (held === web.userId) {
        const { status } = await deps.verifyAccount();
        if (status !== "unauthenticated") return confirmed(status);
      }
      if (!web.eligible) return { state: "ineligible" };

      let grant = s.webGrant;
      const reusable = grant && grant.userId === web.userId && now() - grant.at < GRANT_VERIFIER_MS;
      // Without a key only the person's click can connect, so nothing is issued and no pause.
      const known = Boolean(s.deviceKeys && s.deviceKeys[web.userId]);
      if (known && s.webRetry && s.webRetry.userId === web.userId && now() < s.webRetry.at) {
        return { state: s.webFailures ? "auth_required" : "connecting" };
      }
      if (!reusable) {
        const { verifier, challenge } = await newPkcePair(deps.crypto);
        grant = { verifier, challenge, userId: web.userId, at: now() };
      }
      await deps.setStorage({
        webGrant: grant,
        ...(known ? { webRetry: { userId: web.userId, at: now() + GRANT_RETRY_MS } } : {}),
      });
      return { state: known ? "connecting" : "consent_required", challenge: grant.challenge };
    }

    async function exchange(code) {
      const s = await deps.getStorage(["webGrant", "serverUrl", "authToken", "deviceKeys"]);
      const grant = s.webGrant;
      // Another tab got there first.
      if (!grant) return { state: tokenUserId(s.authToken) ? "connected" : "connecting" };
      const serverUrl = serverOf(s);
      const deviceKey = (s.deviceKeys || {})[grant.userId] || base64url(deps.crypto.getRandomValues(new Uint8Array(32)));
      let res;
      try {
        res = await deps.fetch(serverUrl + "/api/v1/extension/authorize/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ grant: "web", code, codeVerifier: grant.verifier, deviceKey }),
        });
      } catch {
        await backOff(grant.userId);
        return { state: "reconnecting" };
      }
      // The server no longer knows this browser: only the person can connect it again.
      if (res.status === 403 && (await res.clone().json().catch(() => ({}))).code === "device_unknown") {
        await forgetDevice(deps, grant.userId);
        await deps.setStorage(reset);
        return { state: "consent_required" };
      }
      const data = res.ok ? await res.json().catch(() => null) : null;
      // Disconnect was pressed while this was on its way.
      const { webGrant: current } = await deps.getStorage(["webGrant"]);
      if (!current || current.verifier !== grant.verifier) {
        await revokeSession(deps.fetch, serverUrl, data && data.accessToken, deviceKey);
        return { state: "consent_required" };
      }
      // Never accept a session for anyone but the account the page announced.
      if (!data || !data.refreshToken || tokenUserId(data.accessToken) !== grant.userId) {
        await revokeSession(deps.fetch, serverUrl, data && data.accessToken, false);
        await backOff(grant.userId);
        return { state: "auth_required" };
      }
      await deps.setStorage({
        authToken: data.accessToken,
        refreshToken: data.refreshToken,
        tokenExpiresAt: data.expiresAt || null,
        webLinkedUser: grant.userId,
        deviceKeys: { ...(s.deviceKeys || {}), [grant.userId]: deviceKey },
        webGrant: null,
        webFailures: 0,
      });
      return confirmed((await deps.verifyAccount()).status);
    }

    async function run(message) {
      if (message && message.type === "session" && message.web) return session(message.web);
      if (message && message.type === "grant" && typeof message.code === "string") return exchange(message.code);
      // The person pressed Try again on the website.
      if (message && message.type === "retry") await deps.setStorage(reset);
      // The page could not get a code: wait longer each time.
      if (message && message.type === "grant_failed") {
        const { webGrant } = await deps.getStorage(["webGrant"]);
        if (webGrant) await backOff(webGrant.userId);
        return { state: "auth_required" };
      }
      return { state: "connecting" };
    }

    // One at a time: several tabs may speak at once.
    function handle(message) {
      const result = chain.then(() => run(message));
      chain = result.catch(() => {});
      return result;
    }
    return { handle };
  }

  const api = {
    createWebLink, isServerPage, DISCONNECTED,
    revokeSession, forgetDevice, createVault,
    scrubTitle, tokenUserId, ownEvents, NO_SHIFT, MAX_EVENT_AGE_MS,
    isNewerAttendance,
    dueShiftNotice, createShiftNotifier,
    createBrowserConnector, parseAuthorizeResult, newPkcePair,
    describeMonitoring,
    planSessionState,
    createSessionReconciler, createSyncEngine, createAuthManager, tokenExpiryMs, REFRESH_AHEAD_MS, buildSyncBody, BODY_BUDGET_BYTES, SERVER_BODY_LIMIT_BYTES, SYNC_MIN_INTERVAL_MS, BATCH_SIZE, MAX_QUEUE_SIZE, backoffDelay };
  root.TrackMeSync = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
