/* global chrome */

/**
 * TrackMe Extension - Popup Controller
 * Manages employee session state (Clock in, Break, Clock out)
 * and synchronizes telemetry with the Next.js Supervisory Hub.
 */

const DEFAULT_SERVER_URL = "https://track-me-wine.vercel.app";

// State
let isAuthenticated = false;
let currentStatus = "offline";
let sessionStartedAt = null;
let sessionId = null;
let organizationName = null;
let employeeProfile = null;
let serverUrl = DEFAULT_SERVER_URL;
let authToken = "";
let refreshToken = "";
let timerInterval = null;
// unknown | pending | approved | rejected | no_team | not_allowed
let approvalStatus = "unknown";

// DOM Elements
const viewAuth = document.getElementById("view-auth");
const viewAuthenticated = document.getElementById("view-authenticated");
const formLogin = document.getElementById("form-login");
const pairCodeInput = document.getElementById("pair-code");
const btnDoLogin = document.getElementById("btn-do-login");
const btnBrowserConnect = document.getElementById("btn-browser-connect");
const chkAgree = document.getElementById("chk-agree");
const btnSignOut = document.getElementById("btn-sign-out");

const employeeNameEl = document.getElementById("employee-name");
const employeeOrgEl = document.getElementById("employee-org");
const badgeRole = document.getElementById("badge-role");
const badgeApproval = document.getElementById("badge-approval");

const statusBadge = document.getElementById("status-badge");
const statusText = document.getElementById("status-text");
const timerValue = document.getElementById("timer-value");
const sessionTimeLabel = document.getElementById("session-time-label");

const activityBox = document.getElementById("activity-box");
const activityApp = document.getElementById("activity-app");
const activityTitle = document.getElementById("activity-title");

const viewPending = document.getElementById("view-pending");
const btnCheckApproval = document.getElementById("btn-check-approval");
const viewShiftNote = document.getElementById("view-shift-note");

const btnToggleSettings = document.getElementById("btn-toggle-settings");
const settingsPanel = document.getElementById("settings-panel");
const inputServerUrl = document.getElementById("input-server-url");
const btnSaveSettings = document.getElementById("btn-save-settings");
const btnTestConnection = document.getElementById("btn-test-connection");

const alertBanner = document.getElementById("alert-banner");
const alertMessage = document.getElementById("alert-message");
const btnCloseAlert = document.getElementById("btn-close-alert");

const syncDetail = document.getElementById("sync-detail");
const syncStatus = document.getElementById("sync-status");

// Both ways to connect stay off until the person agrees to what is recorded.
function hasAgreed() {
  btnBrowserConnect.disabled = btnDoLogin.disabled = !chkAgree.checked;
  if (chkAgree.checked) return true;
  showAlert("Read what TrackMe records and tick the box to connect.", "warning");
  return false;
}

// Helper to show banners
function showAlert(message, type = "error", duration = 5000) {
  alertBanner.className = `alert-banner ${type}`;
  alertMessage.textContent = message;
  alertBanner.classList.remove("hidden");

  if (duration > 0) {
    setTimeout(() => {
      alertBanner.classList.add("hidden");
    }, duration);
  }
}

// Format seconds into HH:MM:SS
function formatTime(totalSeconds) {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;

  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

// Update duration timer display
function updateTimer() {
  if (!sessionStartedAt || currentStatus === "offline") {
    timerValue.textContent = "00:00:00";
    return;
  }

  const startMs = new Date(sessionStartedAt).getTime();
  const nowMs = Date.now();
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  timerValue.textContent = formatTime(elapsedSeconds);
}

function startTimer() {
  stopTimer();
  updateTimer();
  timerInterval = setInterval(updateTimer, 1000);
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

// Sign-in tokens are refreshed only by the background worker. The popup shows
// what is stored and asks the worker to verify it (CHECK_APPROVAL).

// Render UI according to auth state and current session status
function renderUI() {
  renderSyncStatus();
  if (!isAuthenticated) {
    viewAuth.classList.remove("hidden");
    viewAuthenticated.classList.add("hidden");
    stopTimer();
    return;
  }

  viewAuth.classList.add("hidden");
  viewAuthenticated.classList.remove("hidden");
  // The next connection, perhaps by someone else, asks again.
  chkAgree.checked = false;
  btnBrowserConnect.disabled = btnDoLogin.disabled = true;

  // Populate profile header
  if (employeeProfile) {
    employeeNameEl.textContent =
      employeeProfile.fullName || employeeProfile.email || "Employee";
    employeeOrgEl.textContent =
      organizationName ||
      employeeProfile.organizationName ||
      employeeProfile.email ||
      "Team";
    badgeRole.textContent = employeeProfile.role || "employee";

    if (approvalStatus !== "approved") {
      badgeApproval.className = "approval-badge approval-pending";
      badgeApproval.textContent =
        approvalStatus === "rejected" ? "Not approved" : "Pending Approval";
    } else {
      badgeApproval.className = "approval-badge approval-approved";
      badgeApproval.textContent = "Approved";
    }
  }

  // Reset status classes
  statusBadge.className = "status-badge";

  if (approvalStatus !== "approved") {
    statusBadge.classList.add("status-pending");
    statusText.textContent =
      approvalStatus === "rejected" ? "Not approved" : "Pending Approval";
    sessionTimeLabel.textContent = "Tracking is off";

    viewPending.classList.remove("hidden");
    viewShiftNote.classList.add("hidden");
    activityBox.classList.add("hidden");

    stopTimer();
    timerValue.textContent = "00:00:00";
    return;
  }

  viewPending.classList.add("hidden");
  viewShiftNote.classList.remove("hidden");

  // "Shift" is attendance, as confirmed by the server. Monitoring is shown in
  // the footer and never decides whether you are clocked in.
  if (currentStatus === "active") {
    statusBadge.classList.add("status-active");
    statusText.textContent = "Shift: Clocked in";
    sessionTimeLabel.textContent = "Shift in progress";

    activityBox.classList.remove("hidden");
    startTimer();
  } else if (currentStatus === "paused") {
    statusBadge.classList.add("status-paused");
    statusText.textContent = "Shift: On break";
    sessionTimeLabel.textContent = "On break";

    activityBox.classList.add("hidden");
    startTimer();
  } else {
    statusBadge.classList.add("status-offline");
    statusText.textContent = "Shift: Not clocked in";
    sessionTimeLabel.textContent = "No active shift";

    activityBox.classList.add("hidden");
    stopTimer();
    timerValue.textContent = "00:00:00";
  }
}

// Load state from chrome.storage.local and verify auth
async function loadState() {
  chrome.storage.local.get(
    [
      "serverUrl",
      "authToken",
      "refreshToken",
      "userProfile",
      "sessionStatus",
      "approvalStatus",
      "sessionId",
      "organizationName",
      "sessionStartedAt",
      "eventQueue",
      "lastSyncStatus",
      "lastSyncError",
      "lastCaptureTime",
      "lastActiveTab",
    ],
    async (items) => {
      serverUrl = items.serverUrl || DEFAULT_SERVER_URL;
      authToken = items.authToken || "";
      refreshToken = items.refreshToken || "";
      employeeProfile = items.userProfile || null;
      currentStatus = items.sessionStatus || "offline";
      approvalStatus = items.approvalStatus || "unknown";
      sessionId = items.sessionId || null;
      organizationName = items.organizationName || null;
      sessionStartedAt = items.sessionStartedAt || null;

      inputServerUrl.value = serverUrl;

      queueSize = self.TrackMeSync.ownEvents(items.eventQueue, authToken).length;
      lastSyncStatus = items.lastSyncStatus || "idle";
      lastSyncError = items.lastSyncError || null;
      lastCaptureTime = items.lastCaptureTime || null;
      renderSyncStatus();

      if (items.lastActiveTab) {
        activityApp.textContent = items.lastActiveTab.appName || "Web Browser";
        activityTitle.textContent =
          items.lastActiveTab.title ||
          items.lastActiveTab.domain ||
          "Active Page";
      }

      // A stored connection is shown as connected right away, from storage.
      isAuthenticated = Boolean(authToken);
      renderUI();
      if (!authToken && !refreshToken) return;

      // The background worker checks the account (and refreshes the sign-in if
      // needed). A failed check is never a reason to ask for a new code.
      chrome.runtime.sendMessage({ type: "CHECK_APPROVAL" }, async (res) => {
        const answered = !chrome.runtime.lastError && res;
        if (answered && res.success && res.authenticated === false) {
          // The server refused the stored connection for good.
          await clearConnection();
          renderUI();
          showAlert("Your connection ended. Enter a new code to reconnect.", "warning");
          return;
        }
        // Whatever the worker stored (profile, team, approval) is now current.
        const fresh = await new Promise((resolve) =>
          chrome.storage.local.get(
            ["authToken", "refreshToken", "userProfile", "approvalStatus", "organizationName"],
            (v) => resolve(v || {}),
          ),
        );
        authToken = fresh.authToken || "";
        refreshToken = fresh.refreshToken || "";
        employeeProfile = fresh.userProfile || employeeProfile;
        approvalStatus = fresh.approvalStatus || approvalStatus;
        organizationName = fresh.organizationName || null;
        isAuthenticated = Boolean(authToken);
        renderUI();
        if (!(answered && res.success)) {
          showAlert(
            "Can't reach TrackMe right now. You are still connected and will sync again soon.",
            "warning",
            8000,
          );
        }
      });
    },
  );
}

const popupStorage = {
  getStorage: (keys) => new Promise((resolve) => chrome.storage.local.get(keys, (v) => resolve(v || {}))),
  setStorage: (items) => chrome.storage.local.set(items),
};

// Clear the stored connection (never stores a password).
async function clearConnection() {
  authToken = "";
  refreshToken = "";
  employeeProfile = null;
  isAuthenticated = false;
  approvalStatus = "unknown";
  currentStatus = "offline";
  sessionId = null;
  sessionStartedAt = null;
  activityApp.textContent = "Web Browser";
  activityTitle.textContent = "Waiting for activity...";
  // Unsent events stay: they carry their owner and are sent only when that
  // person connects again (sync-engine.js).
  await chrome.storage.local.set({
    ...self.TrackMeSync.NO_SHIFT,
    authToken: "",
    refreshToken: "",
    tokenExpiresAt: null,
    userProfile: null,
    organizationId: null,
    organizationName: null,
    approvalStatus: "unknown",
  });
}

// Pairing Handler: trade the one-time code from the website for a session
async function handlePair(e) {
  e.preventDefault();
  if (!hasAgreed()) return;
  const code = pairCodeInput.value.trim();

  if (!code) {
    showAlert("Enter the code from the TrackMe website.", "error");
    return;
  }

  btnDoLogin.disabled = true;
  btnDoLogin.textContent = "Connecting...";

  try {
    const res = await fetch(`${serverUrl}/api/v1/extension/pair/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.accessToken) {
      throw new Error(data.error || "Could not connect. Please try again.");
    }

    authToken = data.accessToken;
    refreshToken = data.refreshToken;
    await chrome.storage.local.set({
      authToken,
      refreshToken,
      tokenExpiresAt: data.expiresAt || null,
    });
    pairCodeInput.value = "";
    await self.TrackMeSync.allowAutoConnect(popupStorage, self.TrackMeSync.tokenUserId(authToken));

    showAlert("Connected.", "success", 3000);
    loadState();
  } catch (err) {
    showAlert(err.message, "error");
  } finally {
    btnDoLogin.disabled = !chkAgree.checked;
    btnDoLogin.textContent = "Connect";
  }
}

// Browser sign-in: the worker opens the TrackMe sign-in window and stores the
// session. This popup usually closes meanwhile; it shows the result if it stays open.
function handleBrowserConnect() {
  if (!hasAgreed()) return;
  const btn = btnBrowserConnect;
  btn.disabled = true;
  chrome.runtime.sendMessage({ type: "CONNECT_BROWSER" }, (result) => {
    btn.disabled = !chkAgree.checked;
    if (chrome.runtime.lastError) result = null;
    if (result && result.ok) {
      showAlert("Connected.", "success", 3000);
      loadState();
    } else if (result && result.reason === "denied") {
      showAlert("Connection cancelled.", "info", 3000);
    } else if (result && result.reason === "cancelled") {
      showAlert("Sign-in window closed. Select Connect to TrackMe to try again.", "info", 4000);
    } else {
      showAlert((result && result.error) || "Could not connect. Try again, or use a code.", "error");
    }
  });
}

// Sign Out Handler
async function handleSignOut() {
  stopTimer();
  // Disconnect means off: the website must not reconnect this account by itself,
  // and the agreement is taken back, so a reinstall asks again.
  const token = authToken;
  await self.TrackMeSync.blockAutoConnect(popupStorage, self.TrackMeSync.tokenUserId(token));
  await clearConnection();
  showAlert("Disconnected from TrackMe.", "info", 2500);
  renderUI();
  if (await self.TrackMeSync.revokeSession(fetch, serverUrl, token, true)) {
    await self.TrackMeSync.clearWithdrawal(popupStorage, self.TrackMeSync.tokenUserId(token));
  }
}

// Sync status shown in the footer. Uploads happen automatically in the
// background; this only reports what they are doing.
let lastSyncStatus = "idle";
let lastSyncError = null;
let lastCaptureTime = null;
let queueSize = 0;

function renderSyncStatus() {
  const view = self.TrackMeSync.describeMonitoring({
    signedIn: isAuthenticated,
    approvalStatus,
    sessionStatus: currentStatus,
    queueLength: queueSize,
    lastSyncStatus,
    lastSyncError,
    lastCaptureTime,
    online: navigator.onLine,
  });
  syncStatus.textContent = view.text;
  syncStatus.dataset.state = view.state;
  syncDetail.textContent = view.detail;
}

// Keeps "Last activity 12s ago" fresh while the popup is open.
setInterval(renderSyncStatus, 5000);

window.addEventListener("online", () => {
  renderSyncStatus();
  // The worker has no reliable "online" event; tell it to catch up.
  chrome.runtime.sendMessage({ type: "POPUP_OPENED" }, () => void chrome.runtime.lastError);
});
window.addEventListener("offline", renderSyncStatus);

btnToggleSettings.addEventListener("click", () => {
  settingsPanel.classList.toggle("hidden");
});

// The typed server address, or null. Tokens travel to it, so it is https, or a
// server on this computer.
function typedServerUrl() {
  const value = inputServerUrl.value.trim().replace(/\/+$/, "") || DEFAULT_SERVER_URL;
  try {
    const url = new URL(value);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return url.protocol === "https:" || (url.protocol === "http:" && local) ? value : null;
  } catch {
    return null;
  }
}

const sameServer = (url) => new URL(url).origin === new URL(serverUrl).origin;

// Save Settings
async function handleSaveSettings() {
  const urlVal = typedServerUrl();
  if (!urlVal) {
    showAlert("Enter an address that starts with https://", "error");
    return;
  }

  // A sign-in belongs to the server that issued it. It is never sent to another one.
  const moved = authToken && !sameServer(urlVal);
  if (moved) {
    // Ended at the server that issued it, before the address changes.
    const [token, from] = [authToken, serverUrl];
    await clearConnection();
    void self.TrackMeSync.revokeSession(fetch, from, token, false);
  }
  serverUrl = urlVal;
  inputServerUrl.value = serverUrl;
  await chrome.storage.local.set({ serverUrl });

  settingsPanel.classList.add("hidden");
  showAlert(moved ? "Settings saved. Connect again for this server." : "Settings saved.", "success", 2500);
  loadState();
}

// Test Connection
async function handleTestConnection() {
  const testUrl = typedServerUrl();
  if (!testUrl) {
    showAlert("Enter an address that starts with https://", "error");
    return;
  }

  btnTestConnection.disabled = true;
  btnTestConnection.textContent = "Testing...";

  const headers = {};
  // Testing another address must not hand it the sign-in.
  if (authToken && sameServer(testUrl)) headers["Authorization"] = `Bearer ${authToken}`;

  try {
    const res = await fetch(`${testUrl}/api/v1/auth/status`, {
      method: "GET",
      headers,
    });
    if (res.ok) {
      const data = await res.json();
      showAlert(
        `Connected to ${testUrl} (${data.authenticated ? "Signed in" : "Not connected yet"})`,
        "success",
      );
    } else {
      showAlert("Could not reach the server. Check the address.", "error");
    }
  } catch {
    showAlert("Could not reach the server. Check the address.", "error");
  } finally {
    btnTestConnection.disabled = false;
    btnTestConnection.textContent = "Test Connection";
  }
}

if (formLogin) formLogin.addEventListener("submit", handlePair);
btnBrowserConnect.addEventListener("click", handleBrowserConnect);
chkAgree.addEventListener("change", () => {
  btnBrowserConnect.disabled = btnDoLogin.disabled = !chkAgree.checked;
});
if (btnSignOut) btnSignOut.addEventListener("click", handleSignOut);

btnSaveSettings.addEventListener("click", handleSaveSettings);
btnTestConnection.addEventListener("click", handleTestConnection);
btnCloseAlert.addEventListener("click", () =>
  alertBanner.classList.add("hidden"),
);

if (btnCheckApproval) {
  btnCheckApproval.addEventListener("click", () => {
    btnCheckApproval.disabled = true;
    btnCheckApproval.textContent = "Checking Status...";
    chrome.runtime.sendMessage({ type: "CHECK_APPROVAL" }, (res) => {
      btnCheckApproval.disabled = false;
      btnCheckApproval.textContent = "Check Approval Status";
      if (res && res.success) {
        if (res.approvalStatus === "unauthenticated") {
          loadState();
          return;
        }
        approvalStatus = res.approvalStatus;
        renderUI();
        if (approvalStatus === "approved") {
          showAlert("Account approved! Controls unlocked.", "success");
        } else if (approvalStatus === "pending") {
          showAlert("Account still pending manager approval.", "warning");
        } else if (approvalStatus === "rejected") {
          showAlert("Account access rejected.", "error");
        }
      } else {
        showAlert(
          res?.error || "Could not verify status with server.",
          "error",
        );
      }
    });
  });
}

// Storage change listener to keep UI synchronized across tabs/windows
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;

  if (changes.authToken) {
    authToken = changes.authToken.newValue || "";
    isAuthenticated = Boolean(authToken);
    renderUI();
  }
  if (changes.refreshToken) {
    refreshToken = changes.refreshToken.newValue || "";
  }
  if (changes.userProfile) {
    employeeProfile = changes.userProfile.newValue || null;
    renderUI();
  }
  if (changes.sessionId) {
    sessionId = changes.sessionId.newValue || null;
  }
  if (changes.sessionStartedAt) {
    sessionStartedAt = changes.sessionStartedAt.newValue || null;
  }
  if (changes.lastSyncError) {
    // Short reason on hover, for support; the visible text stays plain.
    lastSyncError = changes.lastSyncError.newValue || null;
    syncStatus.title = lastSyncError || "";
    renderSyncStatus();
  }
  if (changes.lastCaptureTime) {
    lastCaptureTime = changes.lastCaptureTime.newValue || null;
    renderSyncStatus();
  }
  if (changes.sessionStatus) {
    currentStatus = changes.sessionStatus.newValue || "offline";
    renderUI();
  }
  if (changes.approvalStatus) {
    approvalStatus = changes.approvalStatus.newValue || "unknown";
    renderUI();
  }
  if (changes.eventQueue) {
    queueSize = self.TrackMeSync.ownEvents(changes.eventQueue.newValue, authToken).length;
    renderSyncStatus();
  }
  if (changes.lastSyncStatus) {
    lastSyncStatus = changes.lastSyncStatus.newValue || "idle";
    renderSyncStatus();
  }
  if (changes.lastActiveTab && changes.lastActiveTab.newValue) {
    const tab = changes.lastActiveTab.newValue;
    activityApp.textContent = tab.appName || "Web Browser";
    activityTitle.textContent = tab.title || tab.domain || "Active Page";
  }
});

// Initial boot
loadState();
// Lets a suspended background worker resume uploading its queue.
chrome.runtime.sendMessage({ type: "POPUP_OPENED" }, () => void chrome.runtime.lastError);
