const WS_URL = "ws://127.0.0.1:4173/ws/extension";

let ws = null;
let isConnected = false;
let reconnectTimer = null;
let heartbeatTimer = null;
let activeTabId = null;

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
      return parsed.hostname.replace(/^www\./, "");
    }
    return "";
  } catch {
    return "";
  }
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

async function syncActiveTab() {
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tabs || !tabs.length) return;

    const tab = tabs[0];
    const changedTab = tab.id !== activeTabId;
    activeTabId = tab.id;

    const domain = extractDomain(tab.url || "");
    const isYouTube = domain === "youtube.com" || domain.endsWith(".youtube.com");

    currentState.is_incognito = Boolean(tab.incognito);
    currentState.domain = domain;
    currentState.page_title = tab.title || "";

    if (!isYouTube || changedTab) {
      resetYouTubeFields();
    }

    connectWS();
    sendState();

    if (isYouTube && tab.id) {
      chrome.tabs.sendMessage(tab.id, { type: "REQUEST_YT_STATE" }).catch(() => {});
    }
  } catch {
  }
}

chrome.tabs.onActivated.addListener(() => {
  syncActiveTab();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tab.active && (changeInfo.url || changeInfo.title || changeInfo.status === "complete")) {
    syncActiveTab();
  }
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) {
    syncActiveTab();
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "YT_STATE" && sender.tab) {
    chrome.tabs.query({ active: true, lastFocusedWindow: true }).then((tabs) => {
      const focusedTab = tabs && tabs[0];
      const isFocused = !focusedTab || focusedTab.id === sender.tab.id;

      if (sender.tab.active && isFocused) {
        activeTabId = sender.tab.id;
        currentState.is_incognito = Boolean(sender.tab.incognito);
        currentState.domain = extractDomain(sender.tab.url || "https://youtube.com");
        currentState.page_title = sender.tab.title || msg.content_title || "";
        currentState.content_type = msg.content_type || "";
        currentState.content_id = msg.content_id || "";
        currentState.content_title = msg.content_title || "";
        currentState.content_channel = msg.content_channel || "";
        currentState.content_meta = msg.content_meta || "";
        currentState.is_short = Boolean(msg.is_short);
        currentState.is_playing = Boolean(msg.is_playing);
        connectWS();
        sendState();
      }
    }).catch(() => {});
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