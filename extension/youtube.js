let lastPayloadKey = "";
let lastUrl = window.location.href;
const boundVideos = new WeakSet();

function getVideoInfoFromUrl() {
  const url = new URL(window.location.href);
  if (url.pathname === "/watch") {
    return { videoId: url.searchParams.get("v") || "", isShort: false };
  }
  if (url.pathname.startsWith("/shorts/")) {
    const parts = url.pathname.split("/").filter(Boolean);
    return { videoId: parts[1] || "", isShort: true };
  }
  if (url.pathname.startsWith("/live/")) {
    const parts = url.pathname.split("/").filter(Boolean);
    return { videoId: parts[1] || "", isShort: false };
  }
  return { videoId: "", isShort: false };
}

function getVideoTitle(isShort) {
  const selectors = isShort
    ? [
        "ytd-reel-video-renderer[is-active] h2.title",
        "ytd-reel-video-renderer[is-active] yt-shorts-video-title-view-model h2",
        "yt-shorts-video-title-view-model h2",
        "h2.ytShortsVideoTitleViewModelShortsVideoTitle",
      ]
    : [
        "ytd-watch-metadata h1 yt-formatted-string",
        "#title h1 yt-formatted-string",
        "h1.ytd-watch-metadata yt-formatted-string",
        "h1.title yt-formatted-string",
      ];

  for (const sel of selectors) {
    const el = document.querySelector(sel);
    const text = el?.textContent?.trim();
    if (text) return text;
  }

  return document.title
    .replace(/^\(\d+\)\s*/, "")
    .replace(/\s*-\s*YouTube\s*$/i, "")
    .trim();
}

function getChannelName(isShort) {
  const selectors = isShort
    ? [
        "ytd-reel-video-renderer[is-active] ytd-channel-name a",
        "ytd-reel-video-renderer[is-active] a[href^='/@']",
        "ytd-reel-player-header-renderer a",
      ]
    : [
        "ytd-watch-metadata ytd-channel-name a",
        "#upload-info #channel-name a",
        "ytd-video-owner-renderer ytd-channel-name a",
        "#owner #channel-name a",
      ];

  for (const sel of selectors) {
    const el = document.querySelector(sel);
    const text = el?.textContent?.trim();
    if (text) return text;
  }
  return "";
}

function getVideoMeta(videoId, isShort) {
  const parts = [];

  const metaVid = document.querySelector('meta[itemprop="videoId"]')?.getAttribute("content");
  if (metaVid && metaVid === videoId) {
    const genre = document.querySelector('meta[itemprop="genre"]')?.getAttribute("content");
    const keywords = document.querySelector('meta[name="keywords"]')?.getAttribute("content");
    if (genre) parts.push(genre);
    if (keywords) parts.push(keywords);
  }

  if (!isShort) {
    const tagEls = document.querySelectorAll('ytd-watch-metadata a[href^="/hashtag/"]');
    tagEls.forEach((el) => {
      const t = el.textContent?.trim();
      if (t) parts.push(t);
    });

    const descEl = document.querySelector("#description-inline-expander, ytd-text-inline-expander");
    const descText = descEl?.textContent?.replace(/\s+/g, " ").trim();
    if (descText) parts.push(descText.slice(0, 260));
  }

  return parts.join(" ").trim().slice(0, 450);
}

function getVideoElement(isShort) {
  if (isShort) {
    const activeShortVideo = document.querySelector("ytd-reel-video-renderer[is-active] video");
    if (activeShortVideo) return activeShortVideo;
  } else {
    const mainVideo = document.querySelector("#movie_player video.html5-main-video");
    if (mainVideo) return mainVideo;
  }

  const videos = Array.from(document.querySelectorAll("video"));
  if (!videos.length) return null;

  const visiblePlaying = videos.find((v) => {
    const r = v.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && !v.paused && !v.ended && v.readyState >= 2;
  });
  if (visiblePlaying) return visiblePlaying;

  const visible = videos.find((v) => {
    const r = v.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && v.readyState >= 1;
  });
  return visible || videos[0];
}

function bindVideoEvents(video) {
  if (!video || boundVideos.has(video)) return;
  boundVideos.add(video);

  ["play", "playing", "pause", "ended", "loadedmetadata", "emptied"].forEach((evt) => {
    video.addEventListener(evt, () => reportState(true));
  });
}

function reportState(force = false) {
  const { videoId, isShort } = getVideoInfoFromUrl();
  const video = getVideoElement(isShort);
  bindVideoEvents(video);

  const isVisible = document.visibilityState === "visible";

  let payload;
  if (!videoId) {
    payload = {
      type: "YT_STATE",
      content_type: "",
      content_id: "",
      content_title: "",
      content_channel: "",
      content_meta: "",
      is_short: false,
      is_playing: false,
    };
  } else {
    const isPlaying = Boolean(
      isVisible &&
      video &&
      !video.paused &&
      !video.ended &&
      video.readyState >= 2
    );

    payload = {
      type: "YT_STATE",
      content_type: "youtube_video",
      content_id: `yt:${videoId}`,
      content_title: getVideoTitle(isShort),
      content_channel: getChannelName(isShort),
      content_meta: getVideoMeta(videoId, isShort),
      is_short: isShort,
      is_playing: isPlaying,
    };
  }

  const key = JSON.stringify(payload);
  if (!force && key === lastPayloadKey) return;
  lastPayloadKey = key;

  try {
    chrome.runtime.sendMessage(payload).catch(() => {});
  } catch {
  }
}

window.addEventListener("yt-navigate-finish", () => {
  lastUrl = window.location.href;
  reportState(true);
  setTimeout(() => reportState(true), 600);
  setTimeout(() => reportState(true), 1500);
});

window.addEventListener("yt-page-data-updated", () => {
  reportState(true);
});

window.addEventListener("popstate", () => {
  setTimeout(() => reportState(true), 400);
});

document.addEventListener("visibilitychange", () => {
  reportState(true);
});

const titleEl = document.querySelector("title");
if (titleEl) {
  new MutationObserver(() => {
    reportState(true);
  }).observe(titleEl, { childList: true });
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "REQUEST_YT_STATE") {
    reportState(true);
  }
});

setInterval(() => {
  if (window.location.href !== lastUrl) {
    lastUrl = window.location.href;
    reportState(true);
  } else {
    reportState(false);
  }
}, 1500);

reportState(true);