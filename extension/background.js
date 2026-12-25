/* global chrome */

/**
 * TrackMe Extension - Background Telemetry Worker (Manifest V3)
 * Tracks active tabs, employee idle states, and syncs buffered telemetry ticks
 * to the Next.js Supervisory Hub.
 */

const DEFAULT_SERVER_URL = "https://track-me-wine.vercel.app";
const IDLE_DETECTION_SECONDS = 300; // 5-minute threshold
const SYNC_ALARM_NAME = "sync_events";
// Fallback wake-up and activity tick. Browsers clamp alarms (Chrome: 30s
// minimum), so this is only a safety net. Uploads are event driven, see
// sync-engine.js.
const SYNC_INTERVAL_MINUTES = 0.5; // 30s: the smallest period Chrome allows

// Chrome loads this file as a service worker and needs importScripts; Firefox
// loads sync-engine.js first through the manifest "scripts" list.
if (typeof importScripts === "function" && !self.TrackMeSync) {
  importScripts("sync-engine.js");
}

// Promise wrappers for chrome.storage.local
function getStorage(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (items) => resolve(items || {}));
  });
}

function setStorage(items) {
  return new Promise((resolve) => {
    chrome.storage.local.set(items, () => resolve());
  });
}

// ---- Account connection -------------------------------------------------
// The extension uses the same Supabase account as the website, connected with
// a one-time code. It stores only session tokens, never a password.
const STATUS_CHECK_INTERVAL_MS = 60 * 1000;

// The sign-in is for the worker and popup only, never for the website bridge. Firefox has no switch.
chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" })?.catch(() => {});

// Token refresh, expiry handling and account verification live in
// sync-engine.js (createAuthManager) so they run once, in this worker, and are
// unit tested. The popup asks this worker instead of refreshing itself.
const auth = self.TrackMeSync.createAuthManager({
  getStorage,
  setStorage,
  fetch: (url, init) => fetch(url, init),
  defaultServerUrl: DEFAULT_SERVER_URL,
});

// Browser sign-in. The popup closes when the sign-in window opens, so the flow
// runs here and the popup reads the result from storage when it reopens.
const browserApi = typeof browser !== "undefined" && browser.identity ? browser : chrome;
const connector = self.TrackMeSync.createBrowserConnector({
  identity: browserApi.identity,
  crypto: self.crypto,
  fetch: (url, init) => fetch(url, init),
  getStorage,
  setStorage,
  defaultServerUrl: DEFAULT_SERVER_URL,
});

// Authenticated request: refreshes shortly before expiry and once on a 401.
// With a userId it is sent as that account or not at all.
function authedFetch(serverUrl, path, options = {}, userId) {
  return auth.authedFetch(path, options, serverUrl, userId);
}

// Ask the server for the verified account state and store it. Approval
// changes made on the website show up here without reinstalling anything.
function verifyAccount() {
  return auth.verifyAccount();
}

async function verifyAccountIfDue() {
  const { lastStatusCheck, authToken } = await getStorage([
    "lastStatusCheck",
    "authToken",
  ]);
  if (!authToken) return;
  if (Date.now() - (lastStatusCheck || 0) < STATUS_CHECK_INTERVAL_MS) return;
  await verifyAccount();
}

// Generate unique UUID v4 for idempotency
function generateUUID() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Helper to extract clean domain from URL
function extractDomain(url) {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.hostname;
    }
    return parsed.protocol.replace(":", "");
  } catch {
    return "";
  }
}

// Helper to derive human-friendly app name from domain and title
function deriveAppName(url, title) {
  const domain = extractDomain(url).toLowerCase();

  const domainMap = {
    "github.com": "GitHub",
    "gitlab.com": "GitLab",
    "bitbucket.org": "Bitbucket",
    "stackoverflow.com": "Stack Overflow",
    "docs.google.com": "Google Docs",
    "sheets.google.com": "Google Sheets",
    "slides.google.com": "Google Slides",
    "drive.google.com": "Google Drive",
    "mail.google.com": "Gmail",
    "calendar.google.com": "Google Calendar",
    "google.com": "Google Search",
    "notion.so": "Notion",
    "linear.app": "Linear",
    "slack.com": "Slack",
    "figma.com": "Figma",
    "jira.atlassian.com": "Jira",
    "atlassian.net": "Atlassian",
    "trello.com": "Trello",
    "youtube.com": "YouTube",
    "linkedin.com": "LinkedIn",
    "twitter.com": "X / Twitter",
    "x.com": "X / Twitter",
    "reddit.com": "Reddit",
    localhost: "Localhost / Dev Server",
    "127.0.0.1": "Localhost / Dev Server",
  };

  for (const [key, name] of Object.entries(domainMap)) {
    if (domain === key || domain.endsWith("." + key)) {
      return name;
    }
  }

  if (domain && domain !== "http" && domain !== "https") {
    // Convert foo.example.com to Example.com or Example
    const parts = domain.split(".");
    if (parts.length >= 2) {
      const mainPart = parts[parts.length - 2];
      return mainPart.charAt(0).toUpperCase() + mainPart.slice(1);
    }
    return domain.charAt(0).toUpperCase() + domain.slice(1);
  }

  if (title) {
    const cleanTitle = title.trim();
    if (cleanTitle.length > 20) {
      return cleanTitle.slice(0, 20) + "...";
    }
    return cleanTitle;
  }

  return "Web Browser";
}

// Get idle status via chrome.idle API
function queryIdleState() {
  return new Promise((resolve) => {
    if (!chrome.idle || !chrome.idle.queryState) {
      resolve("active");
      return;
    }
    chrome.idle.queryState(IDLE_DETECTION_SECONDS, (state) => {
      resolve(state || "active");
    });
  });
}

// Query current active tab in current window
function getActiveTab() {
  return new Promise((resolve) => {
    if (!chrome.tabs || !chrome.tabs.query) {
      resolve(null);
      return;
    }
    chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
      if (tabs && tabs.length > 0) {
        resolve(tabs[0]);
      } else {
        // Fallback: check any active tab
        chrome.tabs.query({ active: true }, (allTabs) => {
          resolve(allTabs && allTabs.length > 0 ? allTabs[0] : null);
        });
      }
    });
  });
}

// Record a telemetry tick into chrome.storage.local queue
async function captureTick(reason = "tick") {
  await reconcileSessionIfDue();
  const storage = await getStorage([
    "sessionStatus",
    "sessionId",
    "organizationId",
    "approvalStatus",
    "authToken",
    "shiftUserId",
  ]);
  // Read together with the shift, so the owner is right even if someone else
  // connects before this is stored.
  const userId = self.TrackMeSync.tokenUserId(storage.authToken);

  if (
    !userId ||
    storage.shiftUserId !== userId ||
    storage.approvalStatus !== "approved" ||
    storage.sessionStatus !== "active" ||
    !storage.sessionId ||
    !storage.organizationId
  ) {
    return;
  }

  const [activeTab, idleState] = await Promise.all([
    getActiveTab(),
    queryIdleState(),
  ]);
  // Signed out, or someone else connected, while the tab was read: record nothing.
  const { authToken } = await getStorage(["authToken"]);
  if (self.TrackMeSync.tokenUserId(authToken) !== userId) return;

  const isActive = idleState === "active";
  const eventType = isActive ? "active_tick" : "idle_tick";
  const fullUrl = activeTab?.url || "";
  const domain = extractDomain(fullUrl);
  const title = self.TrackMeSync.scrubTitle(activeTab?.title);
  const windowTitle = title || (isActive ? "Active Browser Window" : "Idle");
  const appName = deriveAppName(fullUrl, title);

  const tick = {
    idempotency_key: generateUUID(),
    session_id: storage.sessionId,
    user_id: userId,
    timestamp: new Date().toISOString(),
    is_active: isActive,
    event_type: eventType,
    window_title: windowTitle,
    app_name: appName,
    // Host name only. The page address (path, query, tokens) never leaves the browser.
    payload: {
      domain,
      reason,
    },
  };

  // Serialized with uploads so a tick added mid-sync can never be lost.
  await syncEngine.appendEvent(tick, {
    lastCaptureTime: Date.now(),
    lastActiveTab: {
      domain,
      title: windowTitle,
      appName,
      isActive,
      timestamp: tick.timestamp,
    },
  });
  syncEngine.schedule();
}

// Short, readable reason from a failed response (never shown raw to people;
// kept in storage for diagnosis).
async function describeFailure(res) {
  let message = res.statusText || "";
  try {
    const body = await res.json();
    if (body && typeof body.error === "string") message = body.error;
  } catch {
    // body was not JSON
  }
  return `${res.status} ${message}`.trim().slice(0, 160);
}

// Upload one batch. Called by the sync engine; it decides when and retries.
async function sendBatch(sessionId, batch, userId) {
  const { serverUrl } = await getStorage(["serverUrl"]);
  let res;
  try {
    // The server derives the team from the verified account, not from us.
    res = await authedFetch(
      serverUrl || DEFAULT_SERVER_URL,
      "/api/v1/events/sync",
      {
        method: "POST",
        body: self.TrackMeSync.buildSyncBody(sessionId, batch),
      },
      userId,
    );
  } catch (err) {
    // Not sent. The events stay for their owner.
    if (err && err.accountChanged) return { ok: false, kind: "auth" };
    _wasOffline = true;
    return {
      ok: false,
      kind: "offline",
      detail: err instanceof Error ? err.message : "Network error",
    };
  }
  if (res.ok) {
    noteReconnected();
    return { ok: true };
  }
  const detail = await describeFailure(res);
  console.warn("[TrackMe] sync failed:", detail);
  if (res.status === 401 || res.status === 403) {
    await verifyAccount();
    return { ok: false, kind: "auth", detail };
  }
  // Too big for the server's limit: the engine splits the batch, it must not
  // be sent again unchanged.
  if (res.status === 413) return { ok: false, kind: "too_large", detail };
  return { ok: false, kind: "retry", detail };
}

// Service workers get no reliable "online" event. Instead, the first request
// that succeeds after one that failed to connect counts as reconnecting, and
// the shift is checked again (it may have changed while offline).
let _wasOffline = false;
function noteReconnected() {
  if (!_wasOffline) return;
  _wasOffline = false;
  queueMicrotask(() => reconcileSessionNow().catch(() => {}));
}

const syncEngine = self.TrackMeSync.createSyncEngine({
  getStorage,
  setStorage,
  send: sendBatch,
});

// ---- Follow the shift started on the web dashboard -----------------------
// The server is the source of truth for the open shift. Without this the
// extension only knew about shifts it started itself.
async function fetchCurrentSession(userId) {
  const { serverUrl } = await getStorage(["serverUrl"]);
  try {
    const res = await authedFetch(
      serverUrl || DEFAULT_SERVER_URL,
      "/api/v1/sessions/current",
      {},
      userId,
    );
    if (res.status === 401 || res.status === 403) {
      await verifyAccount();
      return { ok: false, kind: "auth" };
    }
    if (!res.ok) return { ok: false, kind: "error" };
    const data = await res.json();
    noteReconnected();
    return {
      ok: true,
      session: data.session || null,
      // Per-user revision: lets the reconciler ignore an older answer.
      attendance: data.attendance || null,
    };
  } catch (err) {
    if (err && err.accountChanged) return { ok: false, kind: "auth" };
    _wasOffline = true;
    return { ok: false, kind: "offline" };
  }
}

const reconcileSession = self.TrackMeSync.createSessionReconciler({
  getStorage,
  setStorage,
  fetchCurrent: fetchCurrentSession,
});

// The end of a scheduled shift. The server ends it; this only says so, and only
// from an answer the server just gave. With no connection nothing is shown.
async function isViewingTrackMe() {
  const { serverUrl } = await getStorage(["serverUrl"]);
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !tab.url) return false;
  const focused = await chrome.windows.get(tab.windowId);
  const url = new URL(tab.url);
  return (
    focused.focused === true &&
    url.origin === new URL(serverUrl || DEFAULT_SERVER_URL).origin &&
    /^\/(member|manager)\/?$/.test(url.pathname)
  );
}

const notifyShift = self.TrackMeSync.createShiftNotifier({
  getStorage,
  setStorage,
  isViewingTrackMe: () => isViewingTrackMe().catch(() => false),
  show: (notice) =>
    chrome.notifications.create(notice.key, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title: "TrackMe",
      message: notice.text,
    }),
});

let _lastReconcileAt = 0;
let _reconciling = null;
const RECONCILE_IDLE_MS = 10 * 1000; // looking for a shift started elsewhere
const RECONCILE_ACTIVE_MS = 30 * 1000; // noticing clock out / break elsewhere

// Check the server's open shift, at most once per interval, and start
// tracking right away if one was just found.
async function reconcileSessionNow({ capture = true } = {}) {
  if (_reconciling) return _reconciling;
  _reconciling = (async () => {
    const { authToken, approvalStatus } = await getStorage([
      "authToken",
      "approvalStatus",
    ]);
    if (!authToken || approvalStatus !== "approved") return;
    _lastReconcileAt = Date.now();
    const outcome = await reconcileSession();
    if (outcome.result.ok && !outcome.stale) {
      const { session } = outcome.result;
      await syncEngine.claimUnowned(outcome.userId, session && session.sessionId);
      await notifyShift(outcome.result.attendance).catch(() => {});
    }
    // Callers that record a tick themselves pass capture:false so one moment
    // never counts as two ticks.
    if (capture && outcome.startedTracking) {
      await captureTick("session_discovered");
    }
  })().finally(() => {
    _reconciling = null;
  });
  return _reconciling;
}

async function reconcileSessionIfDue() {
  const { sessionStatus } = await getStorage(["sessionStatus"]);
  const interval =
    sessionStatus === "active" ? RECONCILE_ACTIVE_MS : RECONCILE_IDLE_MS;
  if (Date.now() - _lastReconcileAt < interval) return;
  await reconcileSessionNow({ capture: false });
}

// Wait until everything queued has been uploaded (used before clock out).
async function flushAllEvents() {
  await syncEngine.drain();
}

// Initialize alarm for periodic telemetry and sync
// Only create the alarm when it is missing or has the wrong period. Creating it
// again restarts its timer, and the worker starts often.
function setupAlarms() {
  if (!chrome.alarms) return;
  chrome.alarms.get(SYNC_ALARM_NAME, (existing) => {
    if (existing && existing.periodInMinutes === SYNC_INTERVAL_MINUTES) return;
    chrome.alarms.create(SYNC_ALARM_NAME, {
      periodInMinutes: SYNC_INTERVAL_MINUTES,
    });
  });
}

// Initialize extension lifecycle
function initialize() {
  if (chrome.idle && chrome.idle.setDetectionInterval) {
    chrome.idle.setDetectionInterval(IDLE_DETECTION_SECONDS);
  }
  setupAlarms();
}

initialize();

// Alarms listener
if (chrome.alarms) {
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === SYNC_ALARM_NAME) {
      await auth.ensureFresh().catch(() => {});
      await verifyAccountIfDue();
      await reconcileSessionNow({ capture: false });
      const storage = await getStorage(["sessionStatus"]);
      if (storage.sessionStatus === "active") {
        await captureTick("periodic_alarm");
      }
      syncEngine.wake();
    }
  });
}

// Pick the queue up again whenever the worker starts or the network returns.
// These are the only ways to resume after the browser suspends the worker.
syncEngine.wake();

// Browser start, install or update, and a new sign-in each need a fresh look at
// the server: whatever is stored here may be hours old. Monitoring starts only
// if the server says there is an open shift.
async function recover() {
  syncEngine.wake();
  await verifyAccount();
  await reconcileSessionNow();
}
if (chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(() => recover().catch(() => {}));
}
if (chrome.runtime.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => recover().catch(() => {}));
  chrome.runtime.onInstalled.addListener(() => addBridgeToOpenTabs().catch(() => {}));
}
// The popup saves a new token when the account is connected.
if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.authToken) return;
    if (changes.authToken.oldValue && !changes.authToken.newValue) {
      revokeSession(changes.authToken.oldValue).catch(() => {});
    }
    if (changes.authToken.newValue && !changes.authToken.oldValue) {
      recover().catch(() => {});
    }
  });
}

// Active Tab Listeners
if (chrome.tabs) {
  // captureTick checks the shift itself (and looks for one started on the
  // web dashboard), so these handlers always call it.
  chrome.tabs.onActivated.addListener(async () => {
    await captureTick("tab_switch");
  });

  chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    if (
      tab.active &&
      (changeInfo.status === "complete" || changeInfo.title || changeInfo.url)
    ) {
      await captureTick("tab_updated");
    }
  });
}

// Idle state change listener
if (chrome.idle) {
  chrome.idle.onStateChanged.addListener(async () => {
    await captureTick("idle_state_changed");
  });
}

// ---- Automatic connection from the signed-in website ----------------------
const webLink = self.TrackMeSync.createWebLink({
  getStorage,
  setStorage,
  fetch: (url, init) => fetch(url, init),
  crypto: self.crypto,
  defaultServerUrl: DEFAULT_SERVER_URL,
  verifyAccount,
  onConnected: () => reconcileSessionNow().catch(() => {}),
});

async function handleWebMessage(message, sender) {
  const { serverUrl } = await getStorage(["serverUrl"]);
  if (!self.TrackMeSync.isServerPage(sender, chrome.runtime.id, serverUrl || DEFAULT_SERVER_URL)) return null;
  return webLink.handle(message);
}

// Tabs that were open before the extension was installed or updated have no bridge yet.
async function addBridgeToOpenTabs() {
  if (!chrome.scripting) return;
  const [bridge] = chrome.runtime.getManifest().content_scripts;
  for (const tab of await chrome.tabs.query({ url: bridge.matches })) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: bridge.js }).catch(() => {});
  }
}

// A dropped sign-in is also ended on the server, not only forgotten here.
async function revokeSession(token) {
  const { serverUrl } = await getStorage(["serverUrl"]);
  await fetch(`${serverUrl || DEFAULT_SERVER_URL}/api/v1/extension/revoke`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
}

// Runtime Message Handling from popup and the website bridge
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === "WEB_LINK") {
    handleWebMessage(request.message, sender)
      .then(sendResponse)
      .catch(() => sendResponse(null));
    return true;
  }

  if (request.type === "GET_STATUS") {
    getStorage([
      "sessionStatus",
      "approvalStatus",
      "sessionId",
      "organizationId",
      "sessionStartedAt",
      "serverUrl",
      "authToken",
      "eventQueue",
      "lastSyncTime",
      "lastSyncStatus",
      "lastSyncError",
      "lastCaptureTime",
      "lastActiveTab",
    ]).then((data) => {
      sendResponse({
        sessionStatus: data.sessionStatus || "offline",
        approvalStatus: data.approvalStatus || "unknown",
        sessionId: data.sessionId || null,
        organizationId: data.organizationId || null,
        sessionStartedAt: data.sessionStartedAt || null,
        serverUrl: data.serverUrl || DEFAULT_SERVER_URL,
        queueLength: self.TrackMeSync.ownEvents(data.eventQueue, data.authToken).length,
        lastSyncTime: data.lastSyncTime || null,
        lastSyncStatus: data.lastSyncStatus || "idle",
        lastSyncError: data.lastSyncError || null,
        lastActiveTab: data.lastActiveTab || null,
      });
    });
    return true; // asynchronous response
  }

  if (request.type === "CONNECT_BROWSER") {
    connector
      .connect()
      .then(async (result) => {
        if (result.ok) {
          await verifyAccount().catch(() => {});
          await reconcileSessionNow().catch(() => {});
        }
        sendResponse(result);
      })
      .catch(() => sendResponse({ ok: false, reason: "failed" }));
    return true;
  }

  if (request.type === "CHECK_APPROVAL") {
    verifyAccount()
      .then((result) => {
        if (result.status === null) {
          sendResponse({
            success: false,
            error: "Could not reach the server. Try again.",
          });
          return;
        }
        sendResponse({
          success: true,
          approvalStatus: result.status,
          authenticated: result.status !== "unauthenticated",
        });
      })
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.type === "POPUP_OPENED") {
    // Not a manual sync: just lets a suspended worker resume its own queue.
    syncEngine.wake();
    reconcileSessionNow()
      .catch(() => {})
      .then(() => sendResponse({ success: true }));
    return true;
  }

  if (request.type === "CAPTURE_TICK") {
    captureTick(request.reason || "manual")
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.type === "FLUSH_AND_RESET") {
    flushAllEvents()
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  return false;
});
