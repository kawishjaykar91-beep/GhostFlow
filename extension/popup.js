document.addEventListener("DOMContentLoaded", () => {
  const dot = document.getElementById("status-dot");
  const statusText = document.getElementById("status-text");
  const tabInfo = document.getElementById("tab-info");

  chrome.runtime.sendMessage({ type: "GET_STATUS" }, (res) => {
    if (chrome.runtime.lastError || !res) {
      dot.classList.remove("online");
      statusText.textContent = "Offline";
      tabInfo.textContent = "Desktop app not running";
      return;
    }

    if (res.connected) {
      dot.classList.add("online");
      statusText.textContent = "Connected";
    } else {
      dot.classList.remove("online");
      statusText.textContent = "Offline";
    }

    const s = res.state || {};
    if (s.content_title && s.is_playing) {
      tabInfo.textContent = `Playing: ${s.content_title}`;
    } else if (s.domain) {
      tabInfo.textContent = s.domain;
    } else {
      tabInfo.textContent = "Waiting for tab...";
    }
  });
});