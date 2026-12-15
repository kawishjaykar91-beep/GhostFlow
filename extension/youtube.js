let lastPayloadKey = "";
let lastUrl = window.location.href;
const boundVideos = new WeakSet();
const metaCache = new Map();
const inFlightFetches = new Set();

function getVideoInfoFromUrl() {
  try {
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
  } catch {
  }
  return { videoId: "", isShort: false };
}

function decodeJsonString(raw) {
  if (!raw) return "";
  try {
    return JSON.parse(`"${raw}"`).trim();
  } catch {
    return raw
      .replace(/\\u0026/g, "&")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\")
      .trim();
  }
}

function decodeHtmlEntities(text) {
  if (!text) return "";
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function extractJsonField(chunk, key) {
  if (!chunk) return "";
  const re = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`);
  const match = chunk.match(re);
  return match ? decodeJsonString(match[1]) : "";
}

function extractJsonKeywords(chunk) {
  if (!chunk) return [];
  const match = chunk.match(/"keywords"\s*:\s*\[([^\]]*)\]/);
  if (!match) return [];
  const items = [];
  const itemRe = /"((?:\\.|[^"\\])*)"/g;
  let m;
  while ((m = itemRe.exec(match[1])) !== null && items.length < 15) {
    const val = decodeJsonString(m[1]);
    if (val) items.push(val);
  }
  return items;
}

function extractFromWatchHtml(html, videoId) {
  let title = "";
  let channel = "";
  let genre = "";
  let keywords = [];

  const detailsMarker = `"videoDetails":{"videoId":"${videoId}"`;
  const detailsIdx = html.indexOf(detailsMarker);
  if (detailsIdx !== -1) {
    const chunk = html.slice(detailsIdx, detailsIdx + 5000);
    title = extractJsonField(chunk, "title");
    channel = extractJsonField(chunk, "author");
    keywords = extractJsonKeywords(chunk);
  }

  const microIdx = html.indexOf('"playerMicroformatRenderer":{');
  if (microIdx !== -1) {
    const chunk = html.slice(microIdx, microIdx + 5000);
    genre = extractJsonField(chunk, "category");
    if (!channel) {
      channel = extractJsonField(chunk, "ownerChannelName");
    }
  }

  if (!genre) {
    const genreMeta = html.match(/<meta\s+itemprop="genre"\s+content="([^"]+)"/i);
    if (genreMeta) genre = decodeHtmlEntities(genreMeta[1]);
  }

  if (!channel) {
    const authorMeta = html.match(
      /<span\s+itemprop="author"[^>]*>[\s\S]{0,300}?<link\s+itemprop="name"\s+content="([^"]+)"/i
    );
    if (authorMeta) channel = decodeHtmlEntities(authorMeta[1]);
  }

  return { title, channel, genre, keywords };
}

async function fetchVideoMetadata(videoId) {
  if (!videoId || metaCache.has(videoId) || inFlightFetches.has(videoId)) return;
  inFlightFetches.add(videoId);

  let info = { title: "", channel: "", genre: "", keywords: [] };

  try {
    const res = await fetch(
      `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      { credentials: "omit" }
    );
    if (res.ok) {
      const html = await res.text();
      info = extractFromWatchHtml(html, videoId);
    }
  } catch {
  }

  if (!info.channel || !info.title) {
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`
      )}&format=json`;
      const res = await fetch(oembedUrl, { credentials: "omit" });
      if (res.ok) {
        const data = await res.json();
        if (!info.channel && data?.author_name) {
          info.channel = String(data.author_name).trim();
        }
        if (!info.title && data?.title) {
          info.title = String(data.title).trim();
        }
      }
    } catch {
    }
  }

  if (metaCache.size >= 100) {
    const oldestKey = metaCache.keys().next().value;
    if (oldestKey) metaCache.delete(oldestKey);
  }
  metaCache.set(videoId, info);
  inFlightFetches.delete(videoId);

  const current = getVideoInfoFromUrl();
  if (current.videoId === videoId) {
    reportState(true);
  }
}

function getVisibleText(selectors) {
  for (const sel of selectors) {
    const nodes = document.querySelectorAll(sel);
    for (const el of nodes) {
      const text = el?.textContent?.replace(/\s+/g, " ").trim();
      if (!text) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return text;
      }
    }
  }
  for (const sel of selectors) {
    const text = document.querySelector(sel)?.textContent?.replace(/\s+/g, " ").trim();
    if (text) return text;
  }
  return "";
}

function getVideoTitle(videoId, isShort) {
  const cached = metaCache.get(videoId);

  const selectors = isShort
    ? [
        "ytd-reel-video-renderer[is-active] h2.title",
        "ytd-reel-video-renderer[is-active] yt-shorts-video-title-view-model h2",
        "ytd-reel-video-renderer[is-active] .ytShortsVideoTitleViewModelShortsVideoTitle",
        "yt-shorts-video-title-view-model h2",
        "h2.ytShortsVideoTitleViewModelShortsVideoTitle",
      ]
    : [
        "ytd-watch-metadata h1 yt-formatted-string",
        "#title h1 yt-formatted-string",
        "h1.ytd-watch-metadata yt-formatted-string",
        "h1.title yt-formatted-string",
      ];

  const domTitle = getVisibleText(selectors);
  if (domTitle) return domTitle;
  if (cached?.title) return cached.title;

  return document.title
    .replace(/^\(\d+\)\s*/, "")
    .replace(/^YouTube\s*[-–—]\s*/i, "")
    .replace(/\s*[-–—]\s*YouTube\s*$/i, "")
    .trim();
}

function getChannelName(videoId, isShort) {
  const cached = metaCache.get(videoId);
  if (cached?.channel) return cached.channel;

  const selectors = isShort
    ? [
        "ytd-reel-video-renderer[is-active] yt-reel-channel-bar-view-model a",
        "ytd-reel-video-renderer[is-active] .ytReelChannelBarViewModelChannelName a",
        "ytd-reel-video-renderer[is-active] ytd-channel-name a",
        "ytd-reel-video-renderer[is-active] a[href^='/@']",
        "ytd-reel-video-renderer[is-active] a[href^='/channel/']",
        "ytd-reel-player-header-renderer a",
      ]
    : [
        "ytd-watch-metadata ytd-video-owner-renderer ytd-channel-name yt-formatted-string a",
        "ytd-watch-metadata ytd-channel-name #text a",
        "ytd-watch-metadata ytd-channel-name a",
        "#upload-info #channel-name a",
        "ytd-video-owner-renderer ytd-channel-name a",
        "#owner #channel-name a",
        "ytd-watch-metadata ytd-channel-name yt-formatted-string",
      ];

  const domChannel = getVisibleText(selectors);
  if (domChannel) return domChannel;

  const metaVid = document.querySelector('meta[itemprop="videoId"]')?.getAttribute("content");
  if (metaVid && metaVid === videoId) {
    const metaChannel = document
      .querySelector('span[itemprop="author"] link[itemprop="name"]')
      ?.getAttribute("content")
      ?.trim();
    if (metaChannel) return metaChannel;
  }

  return "";
}

function getVideoMeta(videoId, isShort) {
  const cached = metaCache.get(videoId);
  const segments = [];

  let genre = cached?.genre || "";
  let keywords = cached?.keywords ? [...cached.keywords] : [];

  const metaVid = document.querySelector('meta[itemprop="videoId"]')?.getAttribute("content");
  if (metaVid && metaVid === videoId) {
    if (!genre) {
      genre = document.querySelector('meta[itemprop="genre"]')?.getAttribute("content")?.trim() || "";
    }
    if (!keywords.length) {
      const kw = document.querySelector('meta[name="keywords"]')?.getAttribute("content") || "";
      if (kw) {
        keywords = kw
          .split(",")
          .map((k) => k.trim())
          .filter(Boolean)
          .slice(0, 15);
      }
    }
  }

  if (genre) segments.push(`genre:${genre}`);
  if (keywords.length) segments.push(`tags:${keywords.join(", ")}`);

  if (!isShort) {
    const hashtags = [];
    document.querySelectorAll('ytd-watch-metadata a[href^="/hashtag/"]').forEach((el) => {
      const t = el.textContent?.trim();
      if (t && !hashtags.includes(t)) hashtags.push(t);
    });
    if (hashtags.length) segments.push(`hashtags:${hashtags.slice(0, 8).join(" ")}`);

    const descEl = document.querySelector("#description-inline-expander, ytd-text-inline-expander");
    const descText = descEl?.textContent?.replace(/\s+/g, " ").trim();
    if (descText) segments.push(descText.slice(0, 200));
  }

  return segments.join(" | ").trim().slice(0, 450);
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
    if (!metaCache.has(videoId) && !inFlightFetches.has(videoId)) {
      fetchVideoMetadata(videoId);
    }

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
      content_title: getVideoTitle(videoId, isShort),
      content_channel: getChannelName(videoId, isShort),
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