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
let organizationId = null;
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

// Trade the stored refresh token for a new access token (same Supabase account).
async function refreshAccessToken() {
  if (!refreshToken) return false;
  try {
    const res = await fetch(`${serverUrl}/api/v1/extension/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) return false;
    const data = await res.json();
    authToken = data.accessToken;
    refreshToken = data.refreshToken;
    await chrome.storage.local.set({
      authToken,
      refreshToken,
      tokenExpiresAt: data.expiresAt || null,
    });
    return true;
  } catch {
    return false;
  }
}

// Authenticated request: one silent refresh on 401, then give up.
async function authedFetch(path, options = {}) {
  const send = () =>
    fetch(`${serverUrl}${path}`, {
      ...options,
      headers: { ...getHeaders(), ...(options.headers || {}) },
    });
  let res = await send();
  if (res.status === 401 && (await refreshAccessToken())) {
    res = await send();
  }
  return res;
}

// Fetch headers helper
function getHeaders() {
  const headers = {
    "Content-Type": "application/json",
  };
  if (authToken) {
    headers["Authorization"] = `Bearer ${authToken}`;
  }
  return headers;
}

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
      "organizationId",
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
      organizationId = items.organizationId || null;
      organizationName = items.organizationName || null;
      sessionStartedAt = items.sessionStartedAt || null;

      inputServerUrl.value = serverUrl;

      queueSize = Array.isArray(items.eventQueue) ? items.eventQueue.length : 0;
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

      // Ask the server for the verified account state.
      try {
        const res = authToken
          ? await authedFetch("/api/v1/auth/status")
          : null;

        if (res && res.ok) {
          const data = await res.json();
          if (data.authenticated) {
            isAuthenticated = true;
            employeeProfile = {
              id: data.userId,
              email: data.email,
              fullName: data.fullName,
              username: data.username,
              role: data.role,
            };
            organizationId = data.organizationId || null;
            organizationName = data.organizationName || null;
            approvalStatus = data.status || "unknown";

            await chrome.storage.local.set({
              userProfile: employeeProfile,
              organizationId,
              organizationName,
              approvalStatus,
            });
          } else {
            // Signed out or the connection was revoked.
            await clearConnection();
          }
        } else if (res && res.status === 401) {
          await clearConnection();
        } else {
          // Server error or offline: keep what we last verified.
          isAuthenticated = Boolean(authToken && employeeProfile);
        }
      } catch {
        isAuthenticated = Boolean(authToken && employeeProfile);
      }

      renderUI();
    },
  );
}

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
  await chrome.storage.local.set({
    authToken: "",
    refreshToken: "",
    userProfile: null,
    approvalStatus: "unknown",
    sessionId: null,
    sessionStartedAt: null,
    sessionStatus: "offline",
  });
}

// Pairing Handler: trade the one-time code from the website for a session
async function handlePair(e) {
  e.preventDefault();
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

    showAlert("Connected.", "success", 3000);
    loadState();
  } catch (err) {
    showAlert(err.message, "error");
  } finally {
    btnDoLogin.disabled = false;
    btnDoLogin.textContent = "Connect";
  }
}

// Sign Out Handler
async function handleSignOut() {
  stopTimer();
  await clearConnection();
  showAlert("Disconnected from TrackMe.", "info", 2500);
  renderUI();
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

// Save Settings
async function handleSaveSettings() {
  const urlVal =
    inputServerUrl.value.trim().replace(/\/+$/, "") || DEFAULT_SERVER_URL;

  serverUrl = urlVal;
  inputServerUrl.value = serverUrl;
  await chrome.storage.local.set({ serverUrl });

  settingsPanel.classList.add("hidden");
  showAlert("Settings saved.", "success", 2500);
  loadState();
}

// Test Connection
async function handleTestConnection() {
  btnTestConnection.disabled = true;
  btnTestConnection.textContent = "Testing...";

  const testUrl =
    inputServerUrl.value.trim().replace(/\/+$/, "") || DEFAULT_SERVER_URL;
  const headers = {};
  if (authToken) headers["Authorization"] = `Bearer ${authToken}`;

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
  if (changes.organizationId) {
    organizationId = changes.organizationId.newValue || null;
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
    const queue = changes.eventQueue.newValue;
    queueSize = Array.isArray(queue) ? queue.length : 0;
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
