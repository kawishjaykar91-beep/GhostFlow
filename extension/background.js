const WS_URL = "ws://127.0.0.1:4173/ws/extension";
const TRACKED_WINDOW_TYPES = ["normal", "app", "popup"];

let ws = null;
let isConnected = false;
let reconnectTimer = null;
let heartbeatTimer = null;
let activeTabId = null;
let lastFocusedWindowId = null;
const ytStateByTab = new Map();

let currentState = {
  is_incognito: false,
  domain: "",
  page_title: "",
  content_type: "",
  content_id: "",
  content_title: "",
  content_channel: "",
  content_meta: "",
  is_short: false,
  is_playing: false,
};

function extractDomain(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
      if (host === "m.youtube.com" || host === "youtu.be") {
        return "youtube.com";
      }
      return host;
    }
    return "";
  } catch {
    return "";
  }
}

function isYouTubeVideoDomain(domain) {
  return domain === "youtube.com";
}

function sendState() {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(currentState));
    } catch {
    }
  }
}

function connectWS() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    ws = new WebSocket(WS_URL);
  } catch {
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    isConnected = true;
    clearTimeout(reconnectTimer);
    syncActiveTab();
    startHeartbeat();
  };

  ws.onclose = () => {
    isConnected = false;
    stopHeartbeat();
    ws = null;
    scheduleReconnect();
  };

  ws.onerror = () => {
    isConnected = false;
    try {
      ws.close();
    } catch {
    }
  };
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    connectWS();
  }, 4000);
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      sendState();
    } else {
      connectWS();
    }
  }, 6000);
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function resetYouTubeFields() {
  currentState.content_type = "";
  currentState.content_id = "";
  currentState.content_title = "";
  currentState.content_channel = "";
  currentState.content_meta = "";
  currentState.is_short = false;
  currentState.is_playing = false;
}

function applyYouTubeFields(msg) {
  currentState.content_type = msg.content_type || "";
  currentState.content_id = msg.content_id || "";
  currentState.content_title = msg.content_title || "";
  currentState.content_channel = msg.content_channel || "";
  currentState.content_meta = msg.content_meta || "";
  currentState.is_short = Boolean(msg.is_short);
  currentState.is_playing = Boolean(msg.is_playing);
}

async function resolveActiveTab(preferredWindowId = null) {
  if (
    typeof preferredWindowId === "number" &&
    preferredWindowId !== chrome.windows.WINDOW_ID_NONE
  ) {
    try {
      const win = await chrome.windows.get(preferredWindowId, { populate: true });
      if (win && TRACKED_WINDOW_TYPES.includes(win.type) && Array.isArray(win.tabs)) {
        const active = win.tabs.find((t) => t.active);
        if (active) return active;
      }
    } catch {
    }
  }

  try {
    const windows = await chrome.windows.getAll({
      populate: true,
      windowTypes: TRACKED_WINDOW_TYPES,
    });

    const focusedWin = windows.find((w) => w.focused);
    if (focusedWin && Array.isArray(focusedWin.tabs)) {
      lastFocusedWindowId = focusedWin.id;
      const active = focusedWin.tabs.find((t) => t.active);
      if (active) return active;
    }

    if (lastFocusedWindowId !== null) {
      const lastWin = windows.find((w) => w.id === lastFocusedWindowId);
      if (lastWin && Array.isArray(lastWin.tabs)) {
        const active = lastWin.tabs.find((t) => t.active);
        if (active) return active;
      }
    }
  } catch {
  }

  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tabs && tabs.length) return tabs[0];
  } catch {
  }

  return null;
}

async function syncActiveTab(preferredWindowId = null) {
  try {
    const tab = await resolveActiveTab(preferredWindowId);
    if (!tab) return;

    const changedTab = tab.id !== activeTabId;
    activeTabId = tab.id;
    if (typeof tab.windowId === "number") {
      lastFocusedWindowId = tab.windowId;
    }

    const domain = extractDomain(tab.url || "");
    const isYouTube = isYouTubeVideoDomain(domain);

    currentState.is_incognito = Boolean(tab.incognito);
    currentState.domain = domain;
    currentState.page_title = tab.title || "";

    if (!isYouTube) {
      resetYouTubeFields();
    } else if (changedTab) {
      const cached = ytStateByTab.get(tab.id);
      if (cached) {
        applyYouTubeFields(cached);
      } else {
        resetYouTubeFields();
      }
    }

    connectWS();
    sendState();

    if (isYouTube && tab.id) {
      chrome.tabs.sendMessage(tab.id, { type: "REQUEST_YT_STATE" }).catch(() => {});
    }
  } catch {
  }
}

chrome.tabs.onActivated.addListener((activeInfo) => {
  syncActiveTab(activeInfo.windowId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tab.active && (changeInfo.url || changeInfo.title || changeInfo.status === "complete")) {
    if (tab.windowId === lastFocusedWindowId || tabId === activeTabId) {
      syncActiveTab(tab.windowId);
    } else {
      syncActiveTab();
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  ytStateByTab.delete(tabId);
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) {
    lastFocusedWindowId = windowId;
    syncActiveTab(windowId);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "YT_STATE" && sender.tab) {
    ytStateByTab.set(sender.tab.id, msg);

    (async () => {
      let isTargetTab = false;

      try {
        const senderWin = await chrome.windows.get(sender.tab.windowId);
        if (
          senderWin &&
          TRACKED_WINDOW_TYPES.includes(senderWin.type) &&
          senderWin.focused &&
          sender.tab.active
        ) {
          lastFocusedWindowId = senderWin.id;
          isTargetTab = true;
        }
      } catch {
      }

      if (!isTargetTab) {
        const focusedTab = await resolveActiveTab();
        if (!focusedTab || focusedTab.id === sender.tab.id) {
          isTargetTab = Boolean(sender.tab.active);
        }
      }

      if (isTargetTab) {
        activeTabId = sender.tab.id;
        currentState.is_incognito = Boolean(sender.tab.incognito);
        currentState.domain = extractDomain(sender.tab.url || "https://youtube.com");
        currentState.page_title = sender.tab.title || msg.content_title || "";
        applyYouTubeFields(msg);
        connectWS();
        sendState();
      }
    })().catch(() => {});
    return;
  }

  if (msg && msg.type === "GET_STATUS") {
    sendResponse({
      connected: isConnected,
      state: currentState,
    });
    return true;
  }
});

chrome.alarms.create("ghostflow-keepalive", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "ghostflow-keepalive") {
    connectWS();
    syncActiveTab();
  }
});

chrome.runtime.onStartup.addListener(() => {
  connectWS();
});

chrome.runtime.onInstalled.addListener(() => {
  connectWS();
});

connectWS();