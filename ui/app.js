let CATEGORIES = [
  "Programming",
  "Education",
  "Science",
  "Technology",
  "Research",
  "Productivity",
  "Creative Work",
  "Exploration & Adventure",
  "Communication",
  "Music",
  "News",
  "Entertainment",
  "Gaming",
  "Other",
];

const CATEGORY_COLORS = {
  Programming: "#ff5226",
  Education: "#10b981",
  Science: "#14b8a6",
  Technology: "#0ea5e9",
  Research: "#06b6d4",
  Productivity: "#22c55e",
  "Creative Work": "#ec4899",
  "Exploration & Adventure": "#84cc16",
  Communication: "#8b5cf6",
  Music: "#d946ef",
  News: "#64748b",
  Entertainment: "#f59e0b",
  Gaming: "#ef4444",
  Other: "#71717a",
  Idle: "#52525b",
};

const RANGE_LABELS = {
  today: "Today",
  yesterday: "Yesterday",
  week: "7 Days",
  month: "30 Days",
  all: "All Time",
};

const RULE_TYPE_META = {
  app: {
    label: "App",
    placeholder: "e.g. code.exe or Unity.exe",
    cls: "tag-accent",
  },
  domain: {
    label: "Website",
    placeholder: "e.g. github.com or reddit.com",
    cls: "tag-focus",
  },
  channel: {
    label: "Channel",
    placeholder: "e.g. 3Blue1Brown or Fireship",
    cls: "tag-danger",
  },
  content_id: {
    label: "Video",
    placeholder: "e.g. dQw4w9WgXcQ",
    cls: "tag-leisure",
  },
};

const SOUND_DSP_LABELS = {
  off: "Idle",
  brown: "LPF 420Hz • LFO Stereo",
  rain: "Pink + Drops • BPF 1.1kHz",
  gamma: "200Hz / 240Hz Binaural",
};

const SCORE_RING_CIRCUMFERENCE = 213.63;

let currentRange = "today";
let currentView = "dashboard";
let currentTrendDays = 7;
let isPaused = false;
let lastPausedRendered = null;
let latestActivity = null;
let latestSummary = null;
let latestTimeline = [];
let latestVideos = [];
let latestYoutube = null;
let latestTrendsDays = [];
let latestTrendsHourly = [];
let latestRules = [];
let latestSnapshots = [];
let latestRuleAudit = null;
let pendingRulePack = null;
let ribbonSegments = [];

let defaultProductiveCats = [
  "Programming",
  "Education",
  "Science",
  "Technology",
  "Research",
  "Productivity",
  "Creative Work",
];
let selectedProductiveCats = new Set(defaultProductiveCats);

let categoryChart = null;
let ytCategoryChart = null;
let trendsChart = null;
let trendsHourlyChart = null;

let toastTimer = null;
let alertSnoozedUntil = 0;
let snoozedStatus = "";

// Focus Sprint state
const sprint = {
  durationSec: 25 * 60,
  remainingSec: 25 * 60,
  running: false,
  drifting: false,
  intervalId: null,
  lastDriftChimeAt: 0,
};

// Procedural Web Audio DSP Soundscape state
const soundscape = {
  ctx: null,
  masterGain: null,
  analyser: null,
  mode: "off",
  volume: 0.4,
  activeNodes: [],
  rafId: null,
};

// Phantom Protocol secret state
let phantomUnlocked = false;
let logoTapCount = 0;
let logoTapTimer = null;
let secretKeyBuffer = "";

// Command Palette state
let cmdOpen = false;
let cmdSelectedIndex = 0;
let cmdFiltered = [];

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getCssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function fmtDuration(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h === 0) return `${m}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function fmtClockMMSS(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function fmtTime(ts) {
  if (!ts) return "";
  return new Date(ts * 1000).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString();
}

function catColor(cat) {
  return CATEGORY_COLORS[cat] || "#71717a";
}

function playTone(type = "drift") {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const specs = {
      drift: { notes: [392.0, 329.63], wave: "sine", step: 0.14, gain: 0.08 },
      complete: { notes: [523.25, 659.25, 783.99], wave: "triangle", step: 0.13, gain: 0.09 },
      phantom: { notes: [329.63, 440.0, 554.37, 659.25, 880.0], wave: "triangle", step: 0.075, gain: 0.07 },
    };
    const cfg = specs[type] || specs.drift;

    cfg.notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = cfg.wave;
      osc.frequency.setValueAtTime(freq, now + idx * cfg.step);
      gain.gain.setValueAtTime(0.0001, now + idx * cfg.step);
      gain.gain.exponentialRampToValueAtTime(cfg.gain, now + idx * cfg.step + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * cfg.step + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * cfg.step);
      osc.stop(now + idx * cfg.step + 0.3);
    });

    setTimeout(() => ctx.close().catch(() => {}), 1100);
  } catch {
    // Ignore audio context restrictions
  }
}

function showToast(message, isError = false) {
  let el = document.getElementById("ghostflow-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "ghostflow-toast";
    document.body.appendChild(el);
  }

  el.textContent = message;
  el.style.opacity = "1";
  el.style.transform = "translateY(0)";
  if (isError) {
    el.style.borderColor = "var(--danger-border)";
    el.style.color = "var(--danger)";
  } else {
    el.style.borderColor = "var(--accent-border)";
    el.style.color = "var(--text)";
  }

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(4px)";
  }, 2800);
}

/* =========================================================
   THEME & PHANTOM PROTOCOL (SECRET UNLOCK)
   ========================================================= */

function updatePhantomUI() {
  const isPhantomTheme = document.documentElement.dataset.theme === "phantom";
  const subEl = document.getElementById("brand-subtext");
  const cpmRow = document.getElementById("phantom-cpm-row");
  const hintEl = document.getElementById("phantom-hint");

  if (subEl) {
    subEl.textContent = isPhantomTheme ? "PHANTOM // OVERCLOCK" : "Telemetry v1";
  }
  if (cpmRow) {
    cpmRow.classList.toggle("hidden", !phantomUnlocked);
  }
  if (hintEl && phantomUnlocked) {
    hintEl.textContent = "Phantom Protocol unlocked — press T or Ctrl+K to cycle Carbon / Paper / Phantom.";
    hintEl.style.color = "var(--accent)";
  }
}

function updatePhantomCadence(act) {
  const valEl = document.getElementById("phantom-cpm-val");
  if (!valEl || !phantomUnlocked) return;

  if (!act || act.is_idle || isPaused) {
    valEl.textContent = "0 /min";
    return;
  }
  const durMin = Math.max(0.15, Number(act.duration_sec || 0) / 60);
  const inputs = Number(act.mouse_clicks || 0) + Number(act.keypresses || 0);
  const cpm = Math.round(inputs / durMin);
  valEl.textContent = `${fmtNum(cpm)} /min`;
}

function applyTheme(theme, silent = false) {
  const valid = ["dark", "light", "phantom"];
  const mode = valid.includes(theme) ? theme : "dark";
  document.documentElement.dataset.theme = mode;
  try {
    localStorage.setItem("ghostflow_theme", mode);
  } catch {
    // ignore storage errors
  }

  const btn = document.getElementById("btn-theme");
  if (btn) {
    const iconName = mode === "dark" ? "sun" : mode === "light" ? "moon" : "zap";
    btn.innerHTML = `<i data-lucide="${iconName}" class="w-4 h-4"></i>`;
    lucide.createIcons();
  }

  updatePhantomUI();
  updateChartThemes();
  if (soundscape.mode === "off") drawIdleOscilloscope();

  if (!silent) {
    const names = {
      dark: "Theme: Carbon Studio",
      light: "Theme: Drafting Paper",
      phantom: "Theme: Phantom Overclock",
    };
    showToast(names[mode] || "Theme updated");
  }
}

function toggleTheme() {
  const cur = document.documentElement.dataset.theme || "dark";
  if (phantomUnlocked) {
    const next = cur === "dark" ? "light" : cur === "light" ? "phantom" : "dark";
    applyTheme(next);
  } else {
    applyTheme(cur === "dark" ? "light" : "dark");
  }
}

function triggerPhantomProtocol() {
  const firstDiscovery = !phantomUnlocked;
  phantomUnlocked = true;
  try {
    localStorage.setItem("ghostflow_phantom_unlocked", "1");
  } catch {
    // ignore storage errors
  }

  playTone("phantom");
  const cur = document.documentElement.dataset.theme || "dark";
  if (firstDiscovery || cur !== "phantom") {
    applyTheme("phantom", true);
    showToast("Phantom Protocol unlocked — Phosphor Overclock + Live Cadence active");
  } else {
    applyTheme("dark", true);
    showToast("Phantom Overclock disengaged (Cadence telemetry remains unlocked)");
  }
  updatePhantomCadence(latestActivity);
}

function updateChartThemes() {
  const gridColor = getCssVar("--chart-grid") || "rgba(255,255,255,0.06)";
  const tickColor = getCssVar("--chart-tick") || "#787883";
  const textColor = getCssVar("--text-secondary") || "#a1a1aa";
  const surfaceColor = getCssVar("--surface") || "#121215";

  [categoryChart, ytCategoryChart].forEach((ch) => {
    if (!ch) return;
    ch.data.datasets[0].borderColor = surfaceColor;
    ch.update("none");
  });

  [trendsChart, trendsHourlyChart].forEach((ch) => {
    if (!ch) return;
    if (ch.options.scales?.x?.ticks) ch.options.scales.x.ticks.color = tickColor;
    if (ch.options.scales?.y?.ticks) ch.options.scales.y.ticks.color = tickColor;
    if (ch.options.scales?.y?.grid) ch.options.scales.y.grid.color = gridColor;
    if (ch.options.plugins?.legend?.labels) {
      ch.options.plugins.legend.labels.color = textColor;
    }
    ch.update("none");
  });
}

/* =========================================================
   PROCEDURAL WEB AUDIO DSP SOUNDSCAPE SYNTHESIZER
   ========================================================= */

function ensureSoundscapeContext() {
  if (!soundscape.ctx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    soundscape.ctx = new AudioCtx();
    soundscape.masterGain = soundscape.ctx.createGain();
    soundscape.masterGain.gain.setValueAtTime(0.0001, soundscape.ctx.currentTime);
    soundscape.analyser = soundscape.ctx.createAnalyser();
    soundscape.analyser.fftSize = 256;
    soundscape.analyser.smoothingTimeConstant = 0.82;
    soundscape.masterGain.connect(soundscape.analyser);
    soundscape.analyser.connect(soundscape.ctx.destination);
  }
  if (soundscape.ctx.state === "suspended") {
    soundscape.ctx.resume().catch(() => {});
  }
  return soundscape.ctx;
}

function createBrownNoiseBuffer(ctx, durationSec = 4) {
  const length = Math.floor(ctx.sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const out = buffer.getChannelData(ch);
    let lastOut = 0.0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      out[i] = Math.max(-1, Math.min(1, lastOut * 3.4));
    }
    // Crossfade loop seam so looping is completely seamless
    const fade = Math.min(2048, Math.floor(length * 0.05));
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      out[length - fade + i] = out[length - fade + i] * (1 - t) + out[i] * t;
    }
  }
  return buffer;
}

function createRainNoiseBuffer(ctx, durationSec = 5) {
  const length = Math.floor(ctx.sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const out = buffer.getChannelData(ch);
    // Paul Kellet pink noise filter state
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    let dropEnv = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.075;
      b6 = white * 0.115926;

      // Occasional soft droplet micro-impulses
      if (Math.random() < 0.00055) {
        dropEnv = 0.14 + Math.random() * 0.18;
      }
      dropEnv *= 0.992;
      const drop = dropEnv * (Math.random() * 2 - 1);
      out[i] = Math.max(-1, Math.min(1, pink + drop));
    }
    const fade = Math.min(2400, Math.floor(length * 0.05));
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      out[length - fade + i] = out[length - fade + i] * (1 - t) + out[i] * t;
    }
  }
  return buffer;
}

function teardownSoundscapeNodes() {
  soundscape.activeNodes.forEach((node) => {
    try {
      if (typeof node.stop === "function") node.stop();
    } catch {
      // already stopped
    }
    try {
      node.disconnect();
    } catch {
      // already disconnected
    }
  });
  soundscape.activeNodes = [];
}

function drawIdleOscilloscope() {
  const canvas = document.getElementById("soundscape-viz");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.strokeStyle = getCssVar("--border-strong") || "#36363f";
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);
  ctx.beginPath();
  ctx.moveTo(8, h / 2);
  ctx.lineTo(w - 8, h / 2);
  ctx.stroke();
  ctx.setLineDash([]);
}

function stopOscilloscopeLoop() {
  if (soundscape.rafId) {
    cancelAnimationFrame(soundscape.rafId);
    soundscape.rafId = null;
  }
  drawIdleOscilloscope();
}

function startOscilloscopeLoop() {
  const canvas = document.getElementById("soundscape-viz");
  if (!canvas || !soundscape.analyser) return;
  const ctx = canvas.getContext("2d");
  const bufLen = soundscape.analyser.frequencyBinCount;
  const data = new Uint8Array(bufLen);

  function frame() {
    if (soundscape.mode === "off" || !soundscape.analyser) {
      stopOscilloscopeLoop();
      return;
    }
    soundscape.analyser.getByteTimeDomainData(data);
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle center grid line
    ctx.strokeStyle = getCssVar("--border") || "#25252b";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    // Waveform trace
    ctx.strokeStyle = getCssVar("--accent") || "#ff5226";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    const sliceW = w / (bufLen - 1);
    for (let i = 0; i < bufLen; i++) {
      const norm = (data[i] - 128) / 128;
      const y = h / 2 + norm * (h * 0.42) * 2.2;
      const x = i * sliceW;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    soundscape.rafId = requestAnimationFrame(frame);
  }

  if (soundscape.rafId) cancelAnimationFrame(soundscape.rafId);
  soundscape.rafId = requestAnimationFrame(frame);
}

function renderSoundscapeUI() {
  document.querySelectorAll(".sound-mode-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.sound === soundscape.mode);
  });
  const label = document.getElementById("soundscape-dsp-label");
  if (label) {
    label.textContent = SOUND_DSP_LABELS[soundscape.mode] || "Idle";
    label.style.color = soundscape.mode === "off" ? "var(--text-muted)" : "var(--accent)";
  }
  const dot = document.getElementById("sprint-sound-dot");
  if (dot) {
    dot.classList.toggle("hidden", soundscape.mode === "off");
  }
}

function setSoundscapeVolume(volFloat) {
  soundscape.volume = Math.max(0, Math.min(1, volFloat));
  const volLabel = document.getElementById("soundscape-vol-label");
  if (volLabel) volLabel.textContent = `${Math.round(soundscape.volume * 100)}%`;

  if (soundscape.ctx && soundscape.masterGain && soundscape.mode !== "off") {
    const target = Math.max(0.0001, soundscape.volume * 0.35);
    soundscape.masterGain.gain.setTargetAtTime(target, soundscape.ctx.currentTime, 0.05);
  }
}

function setSoundscapeMode(mode, silent = false) {
  const valid = ["off", "brown", "rain", "gamma"];
  const nextMode = valid.includes(mode) ? mode : "off";
  soundscape.mode = nextMode;

  if (nextMode === "off") {
    if (soundscape.ctx && soundscape.masterGain) {
      soundscape.masterGain.gain.setTargetAtTime(0.0001, soundscape.ctx.currentTime, 0.06);
      setTimeout(() => {
        if (soundscape.mode === "off") teardownSoundscapeNodes();
      }, 220);
    } else {
      teardownSoundscapeNodes();
    }
    stopOscilloscopeLoop();
    renderSoundscapeUI();
    if (!silent) showToast("Focus Soundscape muted");
    return;
  }

  const ctx = ensureSoundscapeContext();
  if (!ctx) {
    showToast("Web Audio API unavailable in this browser.", true);
    return;
  }

  teardownSoundscapeNodes();
  const now = ctx.currentTime;
  const created = [];

  if (nextMode === "brown") {
    const src = ctx.createBufferSource();
    src.buffer = createBrownNoiseBuffer(ctx, 4);
    src.loop = true;

    const lpf = ctx.createBiquadFilter();
    lpf.type = "lowpass";
    lpf.frequency.setValueAtTime(420, now);
    lpf.Q.setValueAtTime(0.7, now);

    // Slow organic cutoff breathing LFO
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.setValueAtTime(0.08, now);
    lfoGain.gain.setValueAtTime(95, now);
    lfo.connect(lfoGain);
    lfoGain.connect(lpf.frequency);

    src.connect(lpf);
    lpf.connect(soundscape.masterGain);
    src.start(now);
    lfo.start(now);
    created.push(src, lpf, lfo, lfoGain);
  } else if (nextMode === "rain") {
    const src = ctx.createBufferSource();
    src.buffer = createRainNoiseBuffer(ctx, 5);
    src.loop = true;

    const bpf = ctx.createBiquadFilter();
    bpf.type = "bandpass";
    bpf.frequency.setValueAtTime(1100, now);
    bpf.Q.setValueAtTime(0.45, now);

    const shelf = ctx.createBiquadFilter();
    shelf.type = "highshelf";
    shelf.frequency.setValueAtTime(3200, now);
    shelf.gain.setValueAtTime(-6, now);

    src.connect(bpf);
    bpf.connect(shelf);
    shelf.connect(soundscape.masterGain);
    src.start(now);
    created.push(src, bpf, shelf);
  } else if (nextMode === "gamma") {
    // True 40Hz binaural beat (200Hz L / 240Hz R) + subtle warm brown-noise bed
    const oscL = ctx.createOscillator();
    const oscR = ctx.createOscillator();
    const panL = ctx.createStereoPanner();
    const panR = ctx.createStereoPanner();
    const toneGain = ctx.createGain();

    oscL.type = "sine";
    oscR.type = "sine";
    oscL.frequency.setValueAtTime(200, now);
    oscR.frequency.setValueAtTime(240, now);
    panL.pan.setValueAtTime(-0.85, now);
    panR.pan.setValueAtTime(0.85, now);
    toneGain.gain.setValueAtTime(0.28, now);

    oscL.connect(panL);
    oscR.connect(panR);
    panL.connect(toneGain);
    panR.connect(toneGain);
    toneGain.connect(soundscape.masterGain);

    const bedSrc = ctx.createBufferSource();
    bedSrc.buffer = createBrownNoiseBuffer(ctx, 4);
    bedSrc.loop = true;
    const bedLpf = ctx.createBiquadFilter();
    bedLpf.type = "lowpass";
    bedLpf.frequency.setValueAtTime(280, now);
    const bedGain = ctx.createGain();
    bedGain.gain.setValueAtTime(0.35, now);

    bedSrc.connect(bedLpf);
    bedLpf.connect(bedGain);
    bedGain.connect(soundscape.masterGain);

    oscL.start(now);
    oscR.start(now);
    bedSrc.start(now);
    created.push(oscL, oscR, panL, panR, toneGain, bedSrc, bedLpf, bedGain);
  }

  soundscape.activeNodes = created;
  const targetGain = Math.max(0.0001, soundscape.volume * 0.35);
  soundscape.masterGain.gain.cancelScheduledValues(now);
  soundscape.masterGain.gain.setValueAtTime(0.0001, now);
  soundscape.masterGain.gain.linearRampToValueAtTime(targetGain, now + 0.35);

  startOscilloscopeLoop();
  renderSoundscapeUI();

  if (!silent) {
    const labelMap = {
      brown: "Brown Noise DSP active",
      rain: "Deep Rain DSP active",
      gamma: "40Hz Gamma Binaural active (use headphones)",
    };
    showToast(labelMap[nextMode] || "Soundscape active");
  }
}

/* =========================================================
   HIGH-DPI FOCUS TELEMETRY RECEIPT PNG GENERATOR
   ========================================================= */

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function truncateText(ctx, text, maxWidth) {
  const s = String(text || "");
  if (ctx.measureText(s).width <= maxWidth) return s;
  let trimmed = s;
  while (trimmed.length > 1 && ctx.measureText(trimmed + "…").width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed + "…";
}

function generateFocusReceiptPNG() {
  const data = latestSummary;
  if (!data) {
    showToast("Wait a second for telemetry data to load.", true);
    return;
  }

  const W = 960;
  const H = 540;
  const SCALE = 2;
  const canvas = document.createElement("canvas");
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext("2d");
  ctx.scale(SCALE, SCALE);

  const bg = getCssVar("--bg") || "#0b0b0d";
  const surface = getCssVar("--surface") || "#121215";
  const surface2 = getCssVar("--surface-2") || "#18181c";
  const border = getCssVar("--border") || "#25252b";
  const borderStrong = getCssVar("--border-strong") || "#36363f";
  const text = getCssVar("--text") || "#f3f3f1";
  const textSec = getCssVar("--text-secondary") || "#a1a1aa";
  const textMuted = getCssVar("--text-muted") || "#6c6c76";
  const accent = getCssVar("--accent") || "#ff5226";
  const focus = getCssVar("--focus") || "#10b981";
  const leisure = getCssVar("--leisure") || "#f59e0b";
  const idleCol = getCssVar("--idle") || "#3f3f46";

  const fontUI = '"Space Grotesk", "Segoe UI", sans-serif';
  const fontMono = '"JetBrains Mono", Consolas, monospace';

  const totals = data.totals || {};
  const insights = data.insights || {};
  const categories = (data.categories || []).slice(0, 5);
  const apps = (data.apps || []).slice(0, 3);

  const active = Number(totals.active_sec || 0);
  const idle = Number(totals.idle_sec || 0);
  const prod = Number(totals.productive_sec || 0);
  const rec = Number(totals.recreational_sec || 0);
  const prodPct = active > 0 ? Math.round((prod / active) * 100) : 0;
  const recPct = active > 0 ? Math.round((rec / active) * 100) : 0;
  const score = Math.max(0, Math.min(100, Number(insights.focus_score || 0)));

  // Backdrop
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Main Instrument Card
  drawRoundedRect(ctx, 24, 24, W - 48, H - 48, 16);
  ctx.fillStyle = surface;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = borderStrong;
  ctx.stroke();

  // Header strip
  ctx.fillStyle = accent;
  drawRoundedRect(ctx, 48, 46, 26, 26, 6);
  ctx.fill();
  ctx.fillStyle = document.documentElement.dataset.theme === "phantom" ? "#04100e" : "#ffffff";
  ctx.font = `700 13px ${fontMono}`;
  ctx.fillText("GF", 53, 64);

  ctx.fillStyle = text;
  ctx.font = `700 16px ${fontUI}`;
  ctx.fillText("GHOSTFLOW", 84, 59);
  ctx.fillStyle = textMuted;
  ctx.font = `500 10px ${fontMono}`;
  ctx.fillText("LOCAL TELEMETRY RECEIPT", 84, 72);

  // Range pill & date
  const rangeLabel = (RANGE_LABELS[currentRange] || currentRange).toUpperCase();
  const dateStr = new Date().toLocaleString([], {
    month: "short",
    day: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  ctx.font = `600 11px ${fontMono}`;
  const pillW = ctx.measureText(rangeLabel).width + 22;
  drawRoundedRect(ctx, W - 48 - pillW, 46, pillW, 24, 6);
  ctx.fillStyle = surface2;
  ctx.fill();
  ctx.strokeStyle = borderStrong;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.fillText(rangeLabel, W - 48 - pillW + 11, 62);

  ctx.fillStyle = textMuted;
  ctx.font = `400 11px ${fontMono}`;
  ctx.textAlign = "right";
  ctx.fillText(dateStr, W - 48 - pillW - 14, 62);
  ctx.textAlign = "left";

  // Header divider
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(48, 88);
  ctx.lineTo(W - 48, 88);
  ctx.stroke();

  // LEFT HERO BLOCK: Active Time + Ratio Bar
  ctx.fillStyle = textMuted;
  ctx.font = `600 10px ${fontMono}`;
  ctx.fillText("ACTIVE TELEMETRY", 48, 114);

  ctx.fillStyle = text;
  ctx.font = `700 44px ${fontMono}`;
  ctx.fillText(fmtDuration(active), 48, 162);

  ctx.fillStyle = textMuted;
  ctx.font = `500 12px ${fontMono}`;
  ctx.fillText(`IDLE ${fmtDuration(idle)}  •  ${fmtNum(totals.total_clicks)} CLICKS  •  ${fmtNum(totals.total_keypresses)} KEYS`, 48, 186);

  // Ratio bar
  const barX = 48;
  const barY = 204;
  const barW = 510;
  const barH = 12;
  drawRoundedRect(ctx, barX, barY, barW, barH, 6);
  ctx.fillStyle = surface2;
  ctx.fill();

  const totalAll = Math.max(1, active + idle);
  const wProd = (prod / totalAll) * barW;
  const wRec = (rec / totalAll) * barW;
  const wIdle = (idle / totalAll) * barW;

  ctx.save();
  drawRoundedRect(ctx, barX, barY, barW, barH, 6);
  ctx.clip();
  ctx.fillStyle = focus;
  ctx.fillRect(barX, barY, wProd, barH);
  ctx.fillStyle = leisure;
  ctx.fillRect(barX + wProd, barY, wRec, barH);
  ctx.fillStyle = idleCol;
  ctx.fillRect(barX + wProd + wRec, barY, wIdle, barH);
  ctx.restore();

  // Productive / Recreational Readouts
  ctx.fillStyle = focus;
  ctx.font = `700 18px ${fontMono}`;
  ctx.fillText(`${fmtDuration(prod)} (${prodPct}%)`, 48, 244);
  ctx.fillStyle = textMuted;
  ctx.font = `500 10px ${fontMono}`;
  ctx.fillText("PRODUCTIVE", 48, 258);

  ctx.fillStyle = leisure;
  ctx.font = `700 18px ${fontMono}`;
  ctx.fillText(`${fmtDuration(rec)} (${recPct}%)`, 260, 244);
  ctx.fillStyle = textMuted;
  ctx.font = `500 10px ${fontMono}`;
  ctx.fillText("RECREATIONAL", 260, 258);

  // RIGHT HERO BLOCK: Focus Score Dial + Peak + Streak
  drawRoundedRect(ctx, 590, 106, 322, 166, 12);
  ctx.fillStyle = surface2;
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.stroke();

  const cx = 656;
  const cy = 188;
  const radius = 44;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = borderStrong;
  ctx.lineWidth = 8;
  ctx.stroke();

  const scoreColor = score >= 75 ? focus : score >= 45 ? accent : leisure;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * score) / 100);
  ctx.strokeStyle = scoreColor;
  ctx.lineWidth = 8;
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.lineCap = "butt";

  ctx.fillStyle = scoreColor;
  ctx.font = `700 26px ${fontMono}`;
  ctx.textAlign = "center";
  ctx.fillText(String(score), cx, cy + 7);
  ctx.fillStyle = textMuted;
  ctx.font = `600 9px ${fontMono}`;
  ctx.fillText("FOCUS SCORE", cx, cy + 22);
  ctx.textAlign = "left";

  const peakLabel =
    Number(insights.peak_hour_productive_sec || 0) >= 60 && insights.peak_hour_label
      ? insights.peak_hour_label
      : "—";
  const streakLabel = fmtDuration(insights.longest_streak_sec || 0);
  const sessions = Number(insights.deep_work_sessions || 0);

  ctx.fillStyle = textMuted;
  ctx.font = `600 9px ${fontMono}`;
  ctx.fillText("PEAK FOCUS HOUR", 726, 134);
  ctx.fillStyle = text;
  ctx.font = `600 15px ${fontMono}`;
  ctx.fillText(truncateText(ctx, peakLabel, 170), 726, 154);

  ctx.fillStyle = textMuted;
  ctx.font = `600 9px ${fontMono}`;
  ctx.fillText("LONGEST STREAK", 726, 184);
  ctx.fillStyle = focus;
  ctx.font = `600 15px ${fontMono}`;
  ctx.fillText(streakLabel, 726, 204);

  ctx.fillStyle = textMuted;
  ctx.font = `600 9px ${fontMono}`;
  ctx.fillText("DEEP WORK (15M+)", 726, 234);
  ctx.fillStyle = text;
  ctx.font = `600 15px ${fontMono}`;
  ctx.fillText(`${sessions} ${sessions === 1 ? "session" : "sessions"}`, 726, 254);

  // Horizontal mid divider
  ctx.strokeStyle = border;
  ctx.beginPath();
  ctx.moveTo(48, 294);
  ctx.lineTo(W - 48, 294);
  ctx.stroke();

  // BOTTOM LEFT: Top Categories
  ctx.fillStyle = textMuted;
  ctx.font = `600 10px ${fontMono}`;
  ctx.fillText("CATEGORY LEDGER", 48, 320);

  const maxCatSec = Math.max(...categories.map((c) => c.total_sec || 0), 1);
  if (!categories.length) {
    ctx.fillStyle = textMuted;
    ctx.font = `400 12px ${fontUI}`;
    ctx.fillText("No category data recorded yet.", 48, 354);
  } else {
    categories.forEach((cat, idx) => {
      const y = 344 + idx * 27;
      const col = catColor(cat.category);
      const frac = Math.max(0.04, (cat.total_sec || 0) / maxCatSec);

      ctx.fillStyle = col;
      ctx.fillRect(48, y - 9, 8, 8);

      ctx.fillStyle = text;
      ctx.font = `500 12px ${fontUI}`;
      ctx.fillText(truncateText(ctx, cat.category, 145), 64, y);

      drawRoundedRect(ctx, 222, y - 7, 250, 6, 3);
      ctx.fillStyle = surface2;
      ctx.fill();
      drawRoundedRect(ctx, 222, y - 7, 250 * frac, 6, 3);
      ctx.fillStyle = col;
      ctx.fill();

      ctx.fillStyle = textSec;
      ctx.font = `600 11px ${fontMono}`;
      ctx.textAlign = "right";
      ctx.fillText(fmtDuration(cat.total_sec), 548, y);
      ctx.textAlign = "left";
    });
  }

  // BOTTOM RIGHT: Top Applications
  ctx.fillStyle = textMuted;
  ctx.font = `600 10px ${fontMono}`;
  ctx.fillText("TOP APPLICATIONS", 590, 320);

  if (!apps.length) {
    ctx.fillStyle = textMuted;
    ctx.font = `400 12px ${fontUI}`;
    ctx.fillText("No application telemetry yet.", 590, 354);
  } else {
    apps.forEach((a, idx) => {
      const y = 336 + idx * 42;
      drawRoundedRect(ctx, 590, y, 322, 34, 8);
      ctx.fillStyle = surface2;
      ctx.fill();
      ctx.strokeStyle = border;
      ctx.stroke();

      ctx.fillStyle = catColor(a.category);
      ctx.fillRect(602, y + 12, 4, 10);

      ctx.fillStyle = text;
      ctx.font = `600 12px ${fontUI}`;
      ctx.fillText(truncateText(ctx, a.app_name, 195), 616, y + 21);

      ctx.fillStyle = textSec;
      ctx.font = `600 12px ${fontMono}`;
      ctx.textAlign = "right";
      ctx.fillText(fmtDuration(a.total_sec), 898, y + 21);
      ctx.textAlign = "left";
    });
  }

  // Footer
  ctx.fillStyle = textMuted;
  ctx.font = `500 10px ${fontMono}`;
  ctx.fillText("100% LOCAL SQLITE • ZERO CLOUD • NO KEYLOGGING", 48, 496);
  ctx.textAlign = "right";
  ctx.fillStyle = accent;
  ctx.fillText("GHOSTFLOW // DESKTOP INTELLIGENCE", W - 48, 496);
  ctx.textAlign = "left";

  // Trigger download
  const stamp = new Date().toISOString().slice(0, 10);
  const link = document.createElement("a");
  link.download = `ghostflow_receipt_${currentRange}_${stamp}.png`;
  link.href = canvas.toDataURL("image/png");
  document.body.appendChild(link);
  link.click();
  link.remove();

  showToast(`Saved ${RANGE_LABELS[currentRange] || currentRange} Focus Receipt PNG`);
}

/* =========================================================
   NAVIGATION & DRILL-DOWN
   ========================================================= */

function switchView(viewName) {
  currentView = viewName;
  document.querySelectorAll(".nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === viewName);
  });

  document.querySelectorAll(".view-section").forEach((sec) => sec.classList.add("hidden"));
  const target = document.getElementById(`view-${viewName}`);
  if (target) target.classList.remove("hidden");

  if (viewName === "youtube") {
    renderYouTubeSection(latestYoutube, latestVideos);
    if (ytCategoryChart) ytCategoryChart.resize();
  }
  if (viewName === "analytics") {
    fetchTrends();
    if (trendsChart) trendsChart.resize();
    if (trendsHourlyChart) trendsHourlyChart.resize();
  }
  if (viewName === "settings") {
    loadSettingsUI();
    loadRulesUI();
    loadSnapshotsUI();
  }
}

function setRange(rangeVal) {
  currentRange = rangeVal;
  document.querySelectorAll(".range-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.range === rangeVal);
  });
  fetchSummary();
}

function updateTimelineFilterChip() {
  const chip = document.getElementById("timeline-filter-chip");
  const chipText = document.getElementById("timeline-filter-text");
  const searchVal = (document.getElementById("timeline-search")?.value || "").trim();
  const catVal = document.getElementById("timeline-cat-filter")?.value || "all";
  if (!chip || !chipText) return;

  const parts = [];
  if (catVal !== "all") parts.push(`Category: ${catVal}`);
  if (searchVal) parts.push(`Query: "${searchVal}"`);

  if (parts.length) {
    chipText.textContent = parts.join(" • ");
    chip.classList.remove("hidden");
  } else {
    chip.classList.add("hidden");
  }
}

function drillToTimeline({ query = "", category = "all" } = {}) {
  const searchEl = document.getElementById("timeline-search");
  const catEl = document.getElementById("timeline-cat-filter");
  if (searchEl) searchEl.value = query;
  if (catEl) {
    catEl.value = category === "all" || CATEGORIES.includes(category) ? category : "all";
  }
  updateTimelineFilterChip();
  switchView("timeline");
  renderTimeline(latestTimeline);
}

/* =========================================================
   FOCUS SPRINT ENGINE + DRIFT SHIELD
   ========================================================= */

function renderSprintUI() {
  const pill = document.getElementById("btn-sprint");
  const pillLabel = document.getElementById("sprint-pill-label");
  const display = document.getElementById("sprint-timer-display");
  const statusText = document.getElementById("sprint-status-text");
  const driftBadge = document.getElementById("sprint-drift-badge");
  const startBtn = document.getElementById("btn-sprint-start");

  const formatted = fmtClockMMSS(sprint.remainingSec);
  if (display) display.textContent = formatted;

  if (pill && pillLabel) {
    pill.classList.toggle("running", sprint.running && !sprint.drifting);
    pill.classList.toggle("drifting", sprint.running && sprint.drifting);
    if (sprint.running) {
      pillLabel.textContent = sprint.drifting ? `DRIFT ${formatted}` : formatted;
    } else if (sprint.remainingSec < sprint.durationSec && sprint.remainingSec > 0) {
      pillLabel.textContent = `Paused ${formatted}`;
    } else {
      pillLabel.textContent = "Sprint";
    }
  }

  if (startBtn) {
    startBtn.textContent = sprint.running
      ? "Pause Sprint"
      : sprint.remainingSec < sprint.durationSec && sprint.remainingSec > 0
      ? "Resume Sprint"
      : "Start Sprint";
  }

  if (statusText) {
    if (sprint.running && sprint.drifting) {
      statusText.textContent = "Off-task activity detected";
    } else if (sprint.running) {
      statusText.textContent = "Deep work sprint locked in";
    } else if (sprint.remainingSec === 0) {
      statusText.textContent = "Sprint completed!";
    } else {
      statusText.textContent = "Ready for deep work";
    }
  }

  if (driftBadge) {
    driftBadge.classList.toggle("hidden", !(sprint.running && sprint.drifting));
  }
}

function evaluateSprintDrift() {
  if (!sprint.running || !latestActivity || isPaused) {
    sprint.drifting = false;
    return;
  }

  const dom = (latestActivity.domain || "").toLowerCase();
  const isDashboard = dom === "127.0.0.1" || dom === "localhost";
  const isOffTask = !latestActivity.is_idle && !latestActivity.is_productive && !isDashboard;

  const wasDrifting = sprint.drifting;
  sprint.drifting = isOffTask;

  if (isOffTask) {
    const chimeEnabled = document.getElementById("sprint-drift-toggle")?.checked !== false;
    const now = Date.now();
    if (!wasDrifting || now - sprint.lastDriftChimeAt > 45000) {
      sprint.lastDriftChimeAt = now;
      if (chimeEnabled) playTone("drift");
      showToast(`Sprint Drift Shield: "${latestActivity.category || "Leisure"}" detected`, true);
    }
  }
}

function startSprint(minsOverride = null) {
  if (minsOverride) {
    sprint.durationSec = minsOverride * 60;
    sprint.remainingSec = sprint.durationSec;
    document.querySelectorAll(".sprint-preset-btn").forEach((b) => {
      b.classList.toggle("active", parseInt(b.dataset.mins, 10) === minsOverride);
    });
  }
  if (sprint.remainingSec <= 0) {
    sprint.remainingSec = sprint.durationSec;
  }
  sprint.running = true;
  clearInterval(sprint.intervalId);
  sprint.intervalId = setInterval(() => {
    if (!sprint.running) return;
    sprint.remainingSec = Math.max(0, sprint.remainingSec - 1);
    if (sprint.remainingSec === 0) {
      sprint.running = false;
      sprint.drifting = false;
      clearInterval(sprint.intervalId);
      playTone("complete");
      showToast("Focus Sprint complete! Great deep work block.");
    } else {
      evaluateSprintDrift();
    }
    renderSprintUI();
  }, 1000);
  evaluateSprintDrift();
  renderSprintUI();
  showToast(`Focus Sprint started (${Math.round(sprint.durationSec / 60)}m)`);
}

function pauseSprint() {
  sprint.running = false;
  sprint.drifting = false;
  clearInterval(sprint.intervalId);
  renderSprintUI();
}

function resetSprint() {
  pauseSprint();
  sprint.remainingSec = sprint.durationSec;
  renderSprintUI();
}

/* =========================================================
   COMMAND PALETTE (CTRL + K)
   ========================================================= */

function getCommandList() {
  const list = [
    { group: "Navigate", label: "Go to Overview", shortcut: "1", run: () => switchView("dashboard") },
    { group: "Navigate", label: "Go to YouTube Intel", shortcut: "2", run: () => switchView("youtube") },
    { group: "Navigate", label: "Go to Activity Timeline", shortcut: "3", run: () => switchView("timeline") },
    { group: "Navigate", label: "Go to Productivity Trends", shortcut: "4", run: () => switchView("analytics") },
    { group: "Navigate", label: "Go to Settings & Rules", shortcut: "5", run: () => switchView("settings") },

    { group: "DSP Synth", label: "Soundscape: Brown Noise (Warm LPF)", shortcut: "Audio", run: () => setSoundscapeMode("brown") },
    { group: "DSP Synth", label: "Soundscape: Deep Rain (Pink + Drops)", shortcut: "Audio", run: () => setSoundscapeMode("rain") },
    { group: "DSP Synth", label: "Soundscape: 40Hz Gamma Binaural", shortcut: "Audio", run: () => setSoundscapeMode("gamma") },
    { group: "DSP Synth", label: "Mute Procedural Soundscape", shortcut: "Audio", run: () => setSoundscapeMode("off") },

    { group: "Warmup", label: "Launch 60s Dual N-Back Cognitive Warmup", shortcut: "W", run: () => window.GhostFlowNBack?.open() },

    { group: "Focus Sprint", label: "Start 25m Focus Sprint", shortcut: "Sprint", run: () => startSprint(25) },
    
    {
      group: "Focus Sprint",
      label: sprint.running ? "Pause Active Focus Sprint" : "Resume Focus Sprint",
      shortcut: "Sprint",
      run: () => (sprint.running ? pauseSprint() : startSprint()),
    },
    { group: "Focus Sprint", label: "Reset Focus Sprint Timer", shortcut: "Sprint", run: () => resetSprint() },

    { group: "Range", label: "Switch Date Range: Today", shortcut: "Today", run: () => setRange("today") },
    { group: "Range", label: "Switch Date Range: Yesterday", shortcut: "Yest", run: () => setRange("yesterday") },
    { group: "Range", label: "Switch Date Range: Last 7 Days", shortcut: "7D", run: () => setRange("week") },
    { group: "Range", label: "Switch Date Range: Last 30 Days", shortcut: "30D", run: () => setRange("month") },

    {
      group: "Controls",
      label: isPaused ? "Resume Activity Tracking" : "Pause Activity Tracking",
      shortcut: "Tracker",
      run: () => togglePauseTracking(),
    },
    {
      group: "Controls",
      label: "Switch Theme (Carbon / Paper" + (phantomUnlocked ? " / Phantom)" : ")"),
      shortcut: "T",
      run: () => toggleTheme(),
    },

    { group: "Export", label: "Generate High-DPI Focus Receipt PNG", shortcut: "PNG", run: () => generateFocusReceiptPNG() },
    { group: "Export", label: "Export Activity as CSV (Current Range)", shortcut: "CSV", run: () => triggerExport("activity", "csv") },
    { group: "Export", label: "Export Activity as JSON (Current Range)", shortcut: "JSON", run: () => triggerExport("activity", "json") },
    { group: "Export", label: "Export YouTube Intel as CSV", shortcut: "CSV", run: () => triggerExport("youtube", "csv") },
    { group: "Export", label: "Export YouTube Intel as JSON", shortcut: "JSON", run: () => triggerExport("youtube", "json") },
    { group: "Backup", label: "Create SQLite Snapshot Now", shortcut: "DB", run: () => handleCreateSnapshot("quick") },
    { group: "Backup", label: "Export Category Rule Pack (JSON)", shortcut: "Rules", run: () => triggerRulePackExport() },
  ];

  if (phantomUnlocked) {
    list.splice(5, 0, {
      group: "Phantom",
      label: "Toggle Phantom Overclock Mode",
      shortcut: "Secret",
      run: () => triggerPhantomProtocol(),
    });
  }

  return list;
}

function renderCommandList() {
  const listEl = document.getElementById("cmd-list");
  const q = (document.getElementById("cmd-input")?.value || "").trim().toLowerCase();
  if (!listEl) return;

  const all = getCommandList();
  cmdFiltered = q
    ? all.filter((c) => `${c.group} ${c.label}`.toLowerCase().includes(q))
    : all;

  if (cmdSelectedIndex >= cmdFiltered.length) cmdSelectedIndex = 0;

  if (!cmdFiltered.length) {
    listEl.innerHTML = `<div class="px-3 py-6 text-center text-xs text-[var(--text-muted)]">No matching commands.</div>`;
    return;
  }

  listEl.innerHTML = cmdFiltered
    .map(
      (cmd, idx) => `
      <button type="button" data-cmd-idx="${idx}" class="cmd-item ${idx === cmdSelectedIndex ? "selected" : ""}">
        <span class="flex items-center gap-2.5 min-w-0">
          <span class="eyebrow w-20 shrink-0">${esc(cmd.group)}</span>
          <span class="truncate">${esc(cmd.label)}</span>
        </span>
        <span class="kbd shrink-0">${esc(cmd.shortcut)}</span>
      </button>
    `
    )
    .join("");
}

function openCommandPalette() {
  const backdrop = document.getElementById("cmd-backdrop");
  const input = document.getElementById("cmd-input");
  if (!backdrop || !input) return;
  cmdOpen = true;
  cmdSelectedIndex = 0;
  input.value = "";
  backdrop.classList.remove("hidden");
  renderCommandList();
  setTimeout(() => input.focus(), 10);
}

function closeCommandPalette() {
  const backdrop = document.getElementById("cmd-backdrop");
  if (backdrop) backdrop.classList.add("hidden");
  cmdOpen = false;
}

function executeSelectedCommand(idx = cmdSelectedIndex) {
  const cmd = cmdFiltered[idx];
  if (!cmd) return;
  closeCommandPalette();
  cmd.run();
}

/* =========================================================
   SCRUBBABLE DAY RIBBON
   ========================================================= */

function describeSlice(it) {
  if (it.is_idle) {
    return { title: "Idle", subtitle: "No input detected", query: "" };
  }
  if (it.content_id && it.content_title) {
    const kind = it.content_type === "youtube_short" ? "YouTube Short" : "YouTube";
    return {
      title: it.content_title,
      subtitle: it.content_channel || kind,
      query: it.content_title,
    };
  }
  if (it.domain) {
    return {
      title: it.domain,
      subtitle: it.page_title || it.app_name || "",
      query: it.domain,
    };
  }
  return {
    title: it.app_name || "Unknown",
    subtitle: it.window_title || "",
    query: it.app_name || "",
  };
}

function updateRibbonInspector(seg) {
  const inspector = document.getElementById("ribbon-inspector");
  if (!inspector) return;

  if (!seg) {
    inspector.innerHTML = `
      <span class="text-[var(--text-muted)]">Move across the ribbon to scrub chronological activity slices.</span>
      <span class="font-mono text-[11px] text-[var(--text-muted)]">Click any block to drill down &rarr;</span>
    `;
    return;
  }

  const info = describeSlice(seg);
  const color = seg.is_idle ? "var(--idle)" : catColor(seg.category);
  const catLabel = seg.is_idle ? "Idle" : seg.category || "Other";

  inspector.innerHTML = `
    <div class="flex items-center gap-2.5 min-w-0 flex-1">
      <span class="w-2.5 h-2.5 rounded-sm shrink-0" style="background:${color}"></span>
      <span class="font-mono text-[11px] text-[var(--text-muted)] shrink-0">${fmtTime(seg.start_ts)} – ${fmtTime(seg.end_ts)}</span>
      <span class="font-semibold truncate text-[var(--text)]">${esc(info.title)}</span>
      ${info.subtitle ? `<span class="text-[var(--text-muted)] truncate hidden md:inline">&middot; ${esc(info.subtitle)}</span>` : ""}
    </div>
    <div class="flex items-center gap-2.5 shrink-0">
      <span class="tag-pill">${esc(catLabel)}</span>
      <span class="font-mono font-semibold text-[var(--text)]">${fmtDuration(seg.duration_sec)}</span>
    </div>
  `;
}

function renderDayRibbon(timeline) {
  const ribbonEl = document.getElementById("day-ribbon");
  const countEl = document.getElementById("ribbon-count");
  if (!ribbonEl) return;

  const chronological = [...(timeline || [])]
    .filter((it) => Number(it.duration_sec || 0) >= 1)
    .reverse();

  const recent = chronological.length > 140 ? chronological.slice(-140) : chronological;
  ribbonSegments = recent;

  if (countEl) {
    const totalCount = chronological.length;
    countEl.textContent = `${totalCount} ${totalCount === 1 ? "slice" : "slices"}`;
  }

  if (!recent.length) {
    ribbonEl.innerHTML = `<div class="w-full h-full flex items-center justify-center text-xs text-[var(--text-muted)]">Waiting for activity slices in this range...</div>`;
    updateRibbonInspector(null);
    return;
  }

  ribbonEl.innerHTML = recent
    .map((seg, idx) => {
      const weight = Math.max(5, Math.round(seg.duration_sec || 5));
      const color = seg.is_idle ? "var(--idle)" : catColor(seg.category);
      const info = describeSlice(seg);
      return `<div class="ribbon-seg" data-ribbon-idx="${idx}" style="flex:${weight} 1 0%; background:${color};" title="${esc(info.title)} (${fmtDuration(seg.duration_sec)})"></div>`;
    })
    .join("");
}

/* =========================================================
   CATEGORY SELECTS & EXPORTS
   ========================================================= */

function populateNewRuleCategorySelect() {
  const sel = document.getElementById("new-rule-category");
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = CATEGORIES.map(
    (c) => `<option value="${esc(c)}">${esc(c)}</option>`
  ).join("");
  if (prev && CATEGORIES.includes(prev)) sel.value = prev;
}

function populateCategoryFilters() {
  ["yt-cat-filter", "timeline-cat-filter"].forEach((id) => {
    const filterEl = document.getElementById(id);
    if (!filterEl) return;
    const prev = filterEl.value || "all";
    const opts = [
      `<option value="all">All Categories</option>`,
      ...CATEGORIES.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`),
    ];
    filterEl.innerHTML = opts.join("");
    if (prev === "all" || CATEGORIES.includes(prev)) {
      filterEl.value = prev;
    }
  });
}

function syncAvailableCategories(serverCategories) {
  if (!Array.isArray(serverCategories) || !serverCategories.length) return;
  const merged = Array.from(new Set([...CATEGORIES, ...serverCategories.filter(Boolean)]));
  if (merged.length !== CATEGORIES.length) {
    CATEGORIES = merged;
    populateCategoryFilters();
    populateNewRuleCategorySelect();
    renderProductiveCatsGrid();
  }
}

function buildCategorySelect(matchType, pattern, selectedCat, opts = {}) {
  const { hasRule = false, ruleSource = "", showReset = true } = opts;
  const list = CATEGORIES.includes(selectedCat)
    ? CATEGORIES
    : [...CATEGORIES, selectedCat];
  const options = list
    .filter(Boolean)
    .map(
      (c) =>
        `<option value="${esc(c)}" ${c === selectedCat ? "selected" : ""}>${esc(c)}</option>`
    )
    .join("");

  const isDirectRule =
    hasRule && (ruleSource === "" || ruleSource === "video" || matchType === "channel");

  const resetBtn =
    showReset && isDirectRule
      ? `<button
          type="button"
          data-match-type="${esc(matchType)}"
          data-pattern="${esc(pattern)}"
          title="Remove custom ${esc(matchType)} rule"
          class="rule-reset inline-flex items-center justify-center w-5 h-5 rounded border border-[var(--border-strong)] bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--danger)] hover:border-[var(--danger-border)] text-xs leading-none transition"
        >&times;</button>`
      : "";

  const inheritedTag =
    ruleSource === "channel"
      ? `<span title="Inherited from channel rule" class="tag-pill tag-accent" style="padding: 1px 6px; font-size: 10px;">Channel</span>`
      : "";

  return `
    <div class="inline-flex items-center gap-1.5">
      <select
        data-match-type="${esc(matchType)}"
        data-pattern="${esc(pattern)}"
        class="cat-override ${isDirectRule ? "is-rule" : ""}"
      >
        ${options}
      </select>
      ${resetBtn}
      ${inheritedTag}
    </div>
  `;
}

function triggerExport(scope, fmt, rangeOverride = null) {
  const rangeVal = rangeOverride || currentRange || "today";
  const params = new URLSearchParams({
    format: fmt,
    range: rangeVal,
    scope,
  });
  const url = `/api/export?${params.toString()}`;
  const link = document.createElement("a");
  link.href = url;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();

  const rangeLabel = RANGE_LABELS[rangeVal] || rangeVal;
  const scopeLabel = scope === "youtube" ? "YouTube Intel" : "Activity";
  showToast(`Downloading ${rangeLabel} ${scopeLabel} (${fmt.toUpperCase()})...`);
}

/* =========================================================
   SETTINGS: PRODUCTIVE CATEGORIES & RULES MANAGER
   ========================================================= */

function renderProductiveCatsGrid() {
  const grid = document.getElementById("productive-cats-grid");
  const countEl = document.getElementById("prod-cats-count");
  if (!grid) return;

  if (countEl) {
    countEl.textContent = `${selectedProductiveCats.size} productive`;
  }

  grid.innerHTML = CATEGORIES.map((cat) => {
    const isProd = selectedProductiveCats.has(cat);
    const dotColor = catColor(cat);
    return `
      <button
        type="button"
        data-category="${esc(cat)}"
        class="prod-cat-chip ${isProd ? "is-prod" : ""}"
      >
        <span class="w-2 h-2 rounded-full shrink-0" style="background:${dotColor}"></span>
        <span>${esc(cat)}</span>
        <span class="font-mono text-[10px]" style="color:${isProd ? "var(--focus)" : "var(--text-muted)"}">${isProd ? "FOCUS" : "LEISURE"}</span>
      </button>
    `;
  }).join("");
}

function getRuleAuditEntry(rule) {
  const key = `${(rule.match_type || "").toLowerCase()}:${(rule.pattern || "").trim().toLowerCase()}`;
  return latestRuleAudit?.by_key?.[key] || null;
}

function renderRuleAuditSummary(audit) {
  const summary = audit?.summary || {};
  const items = Array.isArray(audit?.items) ? audit.items : [];
  const covPctEl = document.getElementById("audit-coverage-pct");
  const covMetaEl = document.getElementById("audit-coverage-meta");
  const activeEl = document.getElementById("audit-active-count");
  const unusedEl = document.getElementById("audit-unused-count");
  const issuesEl = document.getElementById("audit-issues-count");

  const pct = Number(summary.coverage_pct || 0);
  const coveredSec = Number(summary.covered_sec || 0);
  const coveredInt = Number(summary.covered_intervals || 0);
  const issuesCount = items.filter(
    (it) => it.status === "overlapped" || it.status === "shadowed" || it.status === "redundant"
  ).length;

  if (covPctEl) covPctEl.textContent = `${pct}%`;
  if (covMetaEl) {
    covMetaEl.textContent = `${fmtDuration(coveredSec)} (${fmtNum(coveredInt)} slices)`;
  }
  if (activeEl) activeEl.textContent = fmtNum(summary.active_rules || 0);
  if (unusedEl) unusedEl.textContent = fmtNum(summary.unused_rules || 0);
  if (issuesEl) issuesEl.textContent = fmtNum(issuesCount);
}

function buildRuleAuditCell(audit) {
  if (!audit) {
    return `<span class="tag-pill">Pending</span>`;
  }

  const statusMeta = {
    active: { label: "Active", cls: "tag-focus" },
    unused: { label: "Unused", cls: "" },
    overlapped: { label: "Overlapped", cls: "tag-leisure" },
    shadowed: { label: "Shadowed", cls: "tag-danger" },
    redundant: { label: "Redundant", cls: "tag-leisure" },
  };
  const meta = statusMeta[audit.status] || statusMeta.unused;
  const hitText =
    audit.hit_count > 0
      ? `${fmtNum(audit.hit_count)} ${audit.hit_count === 1 ? "hit" : "hits"} • ${fmtDuration(audit.total_sec)}`
      : "0 hits";

  let detailLine = "";
  if (audit.shadowed_count > 0 && Array.isArray(audit.shadowed_by) && audit.shadowed_by.length) {
    detailLine = `Shadowed ${fmtNum(audit.shadowed_count)}× by ${audit.shadowed_by.slice(0, 2).join(", ")}`;
  } else if (audit.is_redundant && Array.isArray(audit.redundant_with) && audit.redundant_with.length) {
    detailLine = `Same result as ${audit.redundant_with.slice(0, 2).join(", ")}`;
  }

  return `
    <div class="space-y-1">
      <div class="flex items-center gap-1.5 flex-wrap">
        <span class="tag-pill ${meta.cls}" style="padding: 1px 6px; font-size: 10px;">${esc(meta.label)}</span>
        <span class="font-mono text-[11px] text-[var(--text-secondary)]">${esc(hitText)}</span>
      </div>
      ${detailLine ? `<div class="text-[11px] text-[var(--text-muted)] truncate max-w-[220px]" title="${esc(detailLine)}">${esc(detailLine)}</div>` : ""}
    </div>
  `;
}

function renderRulesTable() {
  const tbody = document.getElementById("table-rules");
  const countBadge = document.getElementById("rules-count-badge");
  if (!tbody) return;

  if (countBadge) {
    const n = latestRules.length;
    countBadge.textContent = `${n} ${n === 1 ? "rule" : "rules"}`;
  }

  const typeFilter = document.getElementById("rules-type-filter")?.value || "all";
  const statusFilter = document.getElementById("rules-status-filter")?.value || "all";
  const query = (document.getElementById("rules-search")?.value || "").trim().toLowerCase();

  const filtered = latestRules.filter((r) => {
    if (typeFilter !== "all" && r.match_type !== typeFilter) return false;

    const audit = getRuleAuditEntry(r);
    const status = audit?.status || "unused";
    if (statusFilter !== "all") {
      if (statusFilter === "overlapped") {
        if (status !== "overlapped" && status !== "shadowed") return false;
      } else if (status !== statusFilter) {
        return false;
      }
    }

    if (query) {
      const hay = `${r.match_type} ${r.pattern} ${r.category} ${r.display_title || ""} ${r.display_subtitle || ""} ${status}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    const msg = latestRules.length
      ? "No custom rules match your filter."
      : "No custom rules saved yet. Add one above or override any category dropdown in YouTube Intel or Timeline.";
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="text-center text-xs text-[var(--text-muted)] py-8">${msg}</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered
    .map((r) => {
      const meta = RULE_TYPE_META[r.match_type] || { label: r.match_type, cls: "" };
      const primary =
        r.match_type === "content_id" && r.display_title ? r.display_title : r.pattern;
      const secondary =
        r.match_type === "content_id" && r.display_title
          ? `${r.display_subtitle ? r.display_subtitle + " • " : ""}ID: ${r.pattern}`
          : "";
      const audit = getRuleAuditEntry(r);

      return `
        <tr>
          <td class="whitespace-nowrap">
            <span class="tag-pill ${meta.cls}">${esc(meta.label)}</span>
          </td>
          <td class="max-w-sm">
            <div class="font-medium truncate text-[var(--text)]">${esc(primary)}</div>
            ${secondary ? `<div class="text-xs text-[var(--text-muted)] truncate">${esc(secondary)}</div>` : ""}
          </td>
          <td>
            ${buildCategorySelect(r.match_type, r.pattern, r.category, {
              hasRule: true,
              showReset: false,
            })}
          </td>
          <td>${buildRuleAuditCell(audit)}</td>
          <td class="text-right whitespace-nowrap">
            <button
              type="button"
              data-match-type="${esc(r.match_type)}"
              data-pattern="${esc(r.pattern)}"
              class="rule-reset btn"
              style="padding: 4px 10px; font-size: 11px;"
            >
              Remove
            </button>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function loadRulesUI(notify = false) {
  try {
    const [rulesRes, auditRes] = await Promise.all([
      fetch("/api/rules"),
      fetch("/api/rules/audit"),
    ]);
    const rulesData = await rulesRes.json();
    const auditData = auditRes.ok ? await auditRes.json() : null;

    syncAvailableCategories(rulesData.categories);
    latestRules = Array.isArray(rulesData.items) ? rulesData.items : [];
    latestRuleAudit = auditData;

    renderRuleAuditSummary(latestRuleAudit);
    renderRulesTable();
    if (notify) showToast("Rule audit refreshed");
  } catch (err) {
    console.error(err);
    if (notify) showToast("Could not refresh rule audit.", true);
  }
}

function triggerRulePackExport() {
  const link = document.createElement("a");
  link.href = "/api/rules/export";
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  showToast("Downloading Rule Pack JSON...");
}

function closeRuleImportPreview() {
  pendingRulePack = null;
  document.getElementById("rule-import-preview")?.classList.add("hidden");
  const fileInput = document.getElementById("rule-pack-file-input");
  if (fileInput) fileInput.value = "";
}

function renderRuleImportPreview(preview) {
  const wrap = document.getElementById("rule-import-preview");
  const titleEl = document.getElementById("import-preview-title");
  const countsEl = document.getElementById("import-preview-counts");
  const listEl = document.getElementById("import-preview-list");
  const prodWrap = document.getElementById("import-prod-cats-wrap");
  const prodCheckbox = document.getElementById("import-prod-cats-checkbox");
  const prodHint = document.getElementById("import-prod-cats-hint");
  if (!wrap || !listEl) return;

  const s = preview.summary || {};
  if (titleEl) {
    titleEl.textContent = `${preview.name || "Rule Pack"} (${s.total_in_pack || 0} valid rules)`;
  }

  if (countsEl) {
    const badges = [
      `<span class="tag-pill tag-focus font-mono">${s.new_count || 0} new</span>`,
      `<span class="tag-pill tag-leisure font-mono">${s.conflict_count || 0} conflicts</span>`,
      `<span class="tag-pill font-mono">${s.unchanged_count || 0} unchanged</span>`,
    ];
    if (s.invalid_count > 0) {
      badges.push(`<span class="tag-pill tag-danger font-mono">${s.invalid_count} invalid</span>`);
    }
    countsEl.innerHTML = badges.join("");
  }

  const rows = [];
  (preview.conflicts || []).forEach((c) => {
    const typeNote = c.type_changed
      ? ` (${c.existing_match_type} → ${c.incoming_match_type})`
      : "";
    rows.push(`
      <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[var(--surface)] border border-[var(--leisure-border)]">
        <div class="min-w-0 flex items-center gap-2">
          <span class="tag-pill tag-leisure" style="padding: 1px 6px; font-size: 10px;">CONFLICT</span>
          <span class="font-mono truncate text-[var(--text)]">${esc(c.pattern)}${esc(typeNote)}</span>
        </div>
        <span class="font-mono text-[11px] shrink-0 text-[var(--text-secondary)]">${esc(c.existing_category)} &rarr; <strong class="text-[var(--text)]">${esc(c.incoming_category)}</strong></span>
      </div>
    `);
  });

  (preview.new || []).forEach((r) => {
    rows.push(`
      <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[var(--surface)] border border-[var(--border)]">
        <div class="min-w-0 flex items-center gap-2">
          <span class="tag-pill tag-focus" style="padding: 1px 6px; font-size: 10px;">NEW</span>
          <span class="font-mono text-[10px] uppercase text-[var(--text-muted)]">${esc(r.match_type)}</span>
          <span class="font-mono truncate text-[var(--text)]">${esc(r.pattern)}</span>
        </div>
        <span class="font-mono text-[11px] shrink-0 text-[var(--focus)]">${esc(r.category)}</span>
      </div>
    `);
  });

  (preview.invalid || []).forEach((inv) => {
    rows.push(`
      <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[var(--surface)] border border-[var(--danger-border)]">
        <div class="min-w-0 flex items-center gap-2">
          <span class="tag-pill tag-danger" style="padding: 1px 6px; font-size: 10px;">INVALID</span>
          <span class="font-mono truncate text-[var(--text)]">${esc(inv.pattern || `Item #${inv.index}`)}</span>
        </div>
        <span class="text-[11px] shrink-0 text-[var(--danger)]">${esc(inv.reason || "Invalid rule")}</span>
      </div>
    `);
  });

  if (!rows.length) {
    listEl.innerHTML = `<div class="text-xs text-[var(--text-muted)] py-2">All rules in this pack already match your current rules.</div>`;
  } else {
    const shown = rows.slice(0, 40);
    if (rows.length > 40) {
      shown.push(`<div class="text-center text-[11px] text-[var(--text-muted)] py-1">+${rows.length - 40} more items</div>`);
    }
    listEl.innerHTML = shown.join("");
  }

  const prod = preview.productive_categories;
  if (prodWrap && prodCheckbox && prodHint) {
    if (prod && Array.isArray(prod.incoming) && prod.incoming.length) {
      prodWrap.classList.remove("hidden");
      prodCheckbox.checked = Boolean(prod.has_changes);
      const parts = [];
      if (prod.added?.length) parts.push(`+${prod.added.length}`);
      if (prod.removed?.length) parts.push(`-${prod.removed.length}`);
      prodHint.textContent = parts.length ? `(${parts.join(" / ")})` : "(same as current)";
    } else {
      prodWrap.classList.add("hidden");
      prodCheckbox.checked = false;
      prodHint.textContent = "";
    }
  }

  wrap.classList.remove("hidden");
}

async function handleRulePackFileSelect(file) {
  if (!file) return;
  try {
    const text = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Selected file is not valid JSON.");
    }

    const res = await fetch("/api/rules/import/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pack: parsed }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Could not preview rule pack");

    pendingRulePack = parsed;
    renderRuleImportPreview(data);
  } catch (err) {
    closeRuleImportPreview();
    showToast(err.message || "Could not read rule pack.", true);
  }
}

async function handleApplyRulePackImport() {
  if (!pendingRulePack) return;
  const strategy = document.getElementById("import-strategy")?.value || "overwrite";
  const importProd = Boolean(document.getElementById("import-prod-cats-checkbox")?.checked);
  const btn = document.getElementById("btn-apply-rule-import");

  if (strategy === "replace_all") {
    const ok = confirm("Replace ALL existing custom rules with this rule pack?");
    if (!ok) return;
  }

  if (btn) btn.disabled = true;
  try {
    const res = await fetch("/api/rules/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pack: pendingRulePack,
        strategy,
        import_productive_categories: importProd,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Rule pack import failed");

    closeRuleImportPreview();
    const rowNote = data.updated_rows > 0 ? ` • ${data.updated_rows} slices updated` : "";
    showToast(`Applied ${data.applied_count} rules (${data.skipped_count} skipped)${rowNote}`);
    await Promise.all([
      loadRulesUI(),
      loadSettingsUI(),
      fetchStatus(),
      fetchSummary(),
      fetchTrends(),
    ]);
  } catch (err) {
    showToast(err.message || "Could not apply rule pack.", true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function fmtBytes(bytes) {
  const b = Number(bytes || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function setSnapshotStatus(message, isError = false) {
  const el = document.getElementById("snapshot-status");
  if (!el) return;
  if (!message) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  el.textContent = message;
  el.style.color = isError ? "var(--danger)" : "var(--focus)";
  el.classList.remove("hidden");
}

function renderSnapshotsTable() {
  const tbody = document.getElementById("table-snapshots");
  const badge = document.getElementById("snapshots-count-badge");
  if (!tbody) return;

  if (badge) {
    const n = latestSnapshots.length;
    badge.textContent = `${n} ${n === 1 ? "snapshot" : "snapshots"}`;
  }

  if (!latestSnapshots.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="4" class="text-center text-xs text-[var(--text-muted)] py-8">
          No snapshots yet. Create one above to back up your SQLite database locally.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = latestSnapshots
    .map((s) => {
      const preBadge = s.is_pre_restore
        ? `<span class="tag-pill tag-leisure ml-2" style="padding: 1px 6px; font-size: 10px;">PRE-RESTORE</span>`
        : "";
      const settingsBadge = s.has_settings
        ? `<span class="tag-pill tag-focus ml-1.5" style="padding: 1px 6px; font-size: 10px;">+SETTINGS</span>`
        : "";
      const noteHtml = s.note
        ? `<div class="text-xs text-[var(--text-muted)] truncate mt-0.5">${esc(s.note)}</div>`
        : "";

      return `
        <tr>
          <td class="max-w-sm">
            <div class="flex items-center min-w-0">
              <span class="font-mono text-xs font-medium truncate text-[var(--text)]">${esc(s.filename)}</span>
              ${preBadge}
              ${settingsBadge}
            </div>
            ${noteHtml}
          </td>
          <td class="font-mono text-xs text-[var(--text-secondary)] whitespace-nowrap">${esc(fmtDateTime(s.created_at))}</td>
          <td class="font-mono text-xs text-[var(--text-muted)] whitespace-nowrap">${esc(fmtBytes(s.size_bytes))}</td>
          <td class="text-right whitespace-nowrap">
            <div class="inline-flex items-center gap-1.5">
              <button
                type="button"
                data-snap-restore="${esc(s.filename)}"
                class="btn"
                style="padding: 4px 10px; font-size: 11px;"
              >
                Restore
              </button>
              <button
                type="button"
                data-snap-delete="${esc(s.filename)}"
                class="btn btn-danger"
                style="padding: 4px 10px; font-size: 11px;"
              >
                Delete
              </button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function loadSnapshotsUI(notify = false) {
  try {
    const res = await fetch("/api/snapshots");
    const data = await res.json();
    latestSnapshots = Array.isArray(data.snapshots) ? data.snapshots : [];
    renderSnapshotsTable();
    if (notify) showToast("Snapshots refreshed");
  } catch (err) {
    console.error(err);
    if (notify) showToast("Could not load snapshots.", true);
  }
}

async function handleCreateSnapshot(quickNote = null) {
  const noteInput = document.getElementById("snapshot-note-input");
  const incToggle = document.getElementById("snapshot-include-settings");
  const btn = document.getElementById("btn-create-snapshot");

  const note = quickNote !== null ? quickNote : (noteInput?.value || "").trim();
  const includeSettings = quickNote !== null ? true : incToggle?.checked !== false;

  if (btn) btn.disabled = true;
  setSnapshotStatus("Creating snapshot and running integrity check...");

  try {
    const res = await fetch("/api/snapshots", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note, include_settings: includeSettings }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Snapshot failed");

    if (quickNote === null && noteInput) noteInput.value = "";
    const snapName = data.snapshot?.filename || "snapshot";
    setSnapshotStatus(`Saved ${snapName} (integrity verified).`);
    showToast(`Snapshot created: ${snapName}`);
    await loadSnapshotsUI();
  } catch (err) {
    setSnapshotStatus(err.message || "Could not create snapshot.", true);
    showToast(err.message || "Could not create snapshot.", true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleRestoreSnapshot(filename, triggerBtn = null) {
  const ok = confirm(
    `Restore "${filename}"?\n\nAn automatic pre-restore safety backup of your current database will be saved first.`
  );
  if (!ok) return;

  const incToggle = document.getElementById("snapshot-include-settings");
  const restoreSettings = incToggle?.checked !== false;

  if (triggerBtn) triggerBtn.disabled = true;
  setSnapshotStatus(`Restoring ${filename}...`);

  try {
    const res = await fetch("/api/snapshots/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename, restore_settings: restoreSettings }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Restore failed");

    setSnapshotStatus(`Restored ${data.restored} (safety backup: ${data.safety_backup}).`);
    showToast(`Restored ${data.restored}`);
    await Promise.all([
      loadSnapshotsUI(),
      loadSettingsUI(),
      loadRulesUI(),
      fetchStatus(),
      fetchSummary(),
      fetchTrends(),
    ]);
  } catch (err) {
    setSnapshotStatus(err.message || "Could not restore snapshot.", true);
    showToast(err.message || "Could not restore snapshot.", true);
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

async function handleDeleteSnapshot(filename, triggerBtn = null) {
  if (!confirm(`Delete snapshot "${filename}" permanently?`)) return;

  if (triggerBtn) triggerBtn.disabled = true;
  try {
    const res = await fetch(`/api/snapshots/${encodeURIComponent(filename)}`, {
      method: "DELETE",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Delete failed");

    setSnapshotStatus(`Deleted ${filename}.`);
    showToast(`Deleted snapshot: ${filename}`);
    await loadSnapshotsUI();
  } catch (err) {
    setSnapshotStatus(err.message || "Could not delete snapshot.", true);
    showToast(err.message || "Could not delete snapshot.", true);
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

/* =========================================================
   OVERVIEW RENDERERS
   ========================================================= */

function renderFocusInsights(ins) {
  const peakEl = document.getElementById("insight-peak-hour");
  const peakMetaEl = document.getElementById("insight-peak-meta");
  const streakEl = document.getElementById("insight-longest-streak");
  const streakMetaEl = document.getElementById("insight-streak-meta");
  const scoreEl = document.getElementById("insight-focus-score");
  const ringEl = document.getElementById("score-ring-circle");
  const liveStreakEl = document.getElementById("insight-live-streak");
  const sessionsMetaEl = document.getElementById("insight-sessions-meta");

  if (!peakEl || !streakEl || !scoreEl) return;

  const data = ins || {};
  const peakSec = Number(data.peak_hour_productive_sec || 0);
  const longestSec = Number(data.longest_streak_sec || 0);
  const liveStreakSec = Number(data.current_focus_streak_sec || 0);
  const sessions = Number(data.deep_work_sessions || 0);
  const score = Math.max(0, Math.min(100, Number(data.focus_score || 0)));

  if (peakSec >= 60 && data.peak_hour_label) {
    peakEl.textContent = data.peak_hour_label;
    peakMetaEl.textContent = `${fmtDuration(peakSec)} • ${data.peak_hour_focus_pct || 0}% focus`;
  } else {
    peakEl.textContent = "Not enough data";
    peakMetaEl.textContent = "Need 1m+ focused";
  }

  if (longestSec >= 60) {
    streakEl.textContent = fmtDuration(longestSec);
    const parts = [];
    if (data.longest_streak_window) parts.push(data.longest_streak_window);
    if (data.longest_streak_category) parts.push(data.longest_streak_category);
    streakMetaEl.textContent = parts.length ? parts.join(" • ") : "Uninterrupted focus";
  } else {
    streakEl.textContent = longestSec > 0 ? fmtDuration(longestSec) : "0m";
    streakMetaEl.textContent = "No streak yet";
  }

  scoreEl.textContent = String(score);
  const scoreColor =
    score >= 75 ? "var(--focus)" : score >= 45 ? "var(--accent)" : "var(--leisure)";
  scoreEl.style.color = scoreColor;

  if (ringEl) {
    const offset = SCORE_RING_CIRCUMFERENCE * (1 - score / 100);
    ringEl.style.strokeDashoffset = offset.toFixed(2);
    ringEl.style.stroke = scoreColor;
  }

  if (liveStreakEl) {
    if (liveStreakSec >= 60) {
      liveStreakEl.textContent = `Live ${fmtDuration(liveStreakSec)}`;
      liveStreakEl.classList.remove("hidden");
    } else {
      liveStreakEl.classList.add("hidden");
    }
  }

  const sessWord = sessions === 1 ? "session" : "sessions";
  sessionsMetaEl.textContent = `${sessions} deep work ${sessWord} (15m+)`;
}

function renderFocusGuard(fg) {
  if (!fg) return;

  const pillEl = document.getElementById("fg-status-pill");
  const usageEl = document.getElementById("fg-usage-label");
  const barEl = document.getElementById("fg-progress-bar");
  const msgEl = document.getElementById("fg-message");
  const streakEl = document.getElementById("fg-streak-text");
  const topEl = document.getElementById("fg-top-distraction");
  const cardEl = document.getElementById("focus-guard-card");

  const status = fg.status || "ok";
  const pct = Math.max(0, Math.min(100, Number(fg.used_pct || 0)));

  if (usageEl) {
    usageEl.textContent = `${fmtDuration(fg.used_sec)} / ${fg.budget_min}m used`;
  }
  if (barEl) {
    barEl.style.width = `${pct}%`;
    barEl.style.background = !fg.enabled
      ? "var(--idle)"
      : status === "exceeded"
      ? "var(--danger)"
      : status === "streak_alert" || status === "warning"
      ? "var(--leisure)"
      : "var(--focus)";
  }

  if (pillEl) {
    const styles = {
      disabled: { label: "Disabled", cls: "tag-pill" },
      exceeded: { label: "Over Budget", cls: "tag-pill tag-danger" },
      streak_alert: { label: "Off-Task Streak", cls: "tag-pill tag-leisure" },
      warning: { label: "Near Limit", cls: "tag-pill tag-leisure" },
      ok: { label: "On Track", cls: "tag-pill tag-focus" },
    };
    const st = styles[status] || styles.ok;
    pillEl.textContent = st.label;
    pillEl.className = st.cls;
  }

  if (cardEl) {
    cardEl.style.borderColor =
      fg.enabled && status === "exceeded"
        ? "var(--danger-border)"
        : fg.enabled && (status === "streak_alert" || status === "warning")
        ? "var(--leisure-border)"
        : "";
  }

  if (msgEl) msgEl.textContent = fg.message || "";
  if (streakEl) {
    const streakText = fg.streak_sec > 0 ? fmtDuration(fg.streak_sec) : "0m";
    streakEl.textContent = `Off-task streak: ${streakText} / ${fg.streak_threshold_min}m`;
    streakEl.style.color = fg.streak_alert ? "var(--leisure)" : "";
  }
  if (topEl) {
    topEl.textContent = fg.top_distraction_category
      ? `Top leisure: ${fg.top_distraction_category} (${fmtDuration(fg.top_distraction_sec)})`
      : "Top leisure: None yet";
  }

  const bannerEl = document.getElementById("focus-alert-banner");
  const bannerIcon = document.getElementById("focus-alert-icon");
  const bannerTitle = document.getElementById("focus-alert-title");
  const bannerText = document.getElementById("focus-alert-text");
  if (!bannerEl) return;

  const isAlertState =
    Boolean(fg.enabled) &&
    (status === "exceeded" || status === "streak_alert" || status === "warning");

  if (!isAlertState) {
    bannerEl.classList.add("hidden");
    snoozedStatus = "";
    return;
  }

  const severity = { warning: 1, streak_alert: 2, exceeded: 3 };
  if (snoozedStatus && (severity[status] || 0) > (severity[snoozedStatus] || 0)) {
    alertSnoozedUntil = 0;
    snoozedStatus = "";
  }

  if (Date.now() < alertSnoozedUntil) {
    bannerEl.classList.add("hidden");
    return;
  }

  bannerEl.dataset.status = status;
  bannerEl.className = `alert-strip ${status}`;

  if (status === "exceeded") {
    bannerIcon.style.color = "var(--danger)";
    bannerTitle.style.color = "var(--danger)";
    bannerTitle.textContent = "Daily Leisure Budget Exceeded";
  } else if (status === "streak_alert") {
    bannerIcon.style.color = "var(--leisure)";
    bannerTitle.style.color = "var(--leisure)";
    bannerTitle.textContent = "Distraction Streak Alert";
  } else {
    bannerIcon.style.color = "var(--leisure)";
    bannerTitle.style.color = "var(--leisure)";
    bannerTitle.textContent = "Approaching Daily Leisure Limit";
  }

  bannerText.textContent = fg.message || "";
}

function renderKPIs(totals) {
  const active = Number(totals.active_sec || 0);
  const idle = Number(totals.idle_sec || 0);
  const prod = Number(totals.productive_sec || 0);
  const rec = Number(totals.recreational_sec || 0);
  const totalAll = active + idle;

  const prodPct = active > 0 ? Math.round((prod / active) * 100) : 0;
  const recPct = active > 0 ? Math.round((rec / active) * 100) : 0;

  document.getElementById("kpi-active").textContent = fmtDuration(active);
  document.getElementById("kpi-idle").textContent = `Idle ${fmtDuration(idle)}`;
  document.getElementById("kpi-productive").textContent = fmtDuration(prod);
  document.getElementById("kpi-prod-pct").textContent = `${prodPct}%`;
  document.getElementById("kpi-recreational").textContent = fmtDuration(rec);
  document.getElementById("kpi-rec-pct").textContent = `${recPct}%`;
  document.getElementById("kpi-clicks").textContent = `${fmtNum(totals.total_clicks)} clicks`;
  document.getElementById("kpi-keys").textContent = `${fmtNum(totals.total_keypresses)} keys`;

  const ratioProd = document.getElementById("ratio-prod");
  const ratioRec = document.getElementById("ratio-rec");
  const ratioIdle = document.getElementById("ratio-idle");
  if (ratioProd && ratioRec && ratioIdle) {
    if (totalAll > 0) {
      ratioProd.style.width = `${(prod / totalAll) * 100}%`;
      ratioRec.style.width = `${(rec / totalAll) * 100}%`;
      ratioIdle.style.width = `${(idle / totalAll) * 100}%`;
    } else {
      ratioProd.style.width = "0%";
      ratioRec.style.width = "0%";
      ratioIdle.style.width = "0%";
    }
  }
}

function renderCategoryChart(categories) {
  const ctx = document.getElementById("chart-categories").getContext("2d");
  const legendEl = document.getElementById("category-legend");
  const surfaceColor = getCssVar("--surface") || "#121215";

  if (!categories.length) {
    if (categoryChart) {
      categoryChart.destroy();
      categoryChart = null;
    }
    legendEl.innerHTML = `<p class="text-[var(--text-muted)] text-center py-2">No activity recorded yet.</p>`;
    return;
  }

  const labels = categories.map((c) => c.category);
  const values = categories.map((c) => Math.max(0.1, Math.round((c.total_sec / 60) * 10) / 10));
  const colors = categories.map((c) => catColor(c.category));

  if (!categoryChart) {
    categoryChart = new Chart(ctx, {
      type: "doughnut",
      data: {
        labels,
        datasets: [
          {
            data: values,
            backgroundColor: colors,
            borderColor: surfaceColor,
            borderWidth: 2,
            hoverOffset: 5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "72%",
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (item) => ` ${item.label}: ${fmtDuration(categories[item.dataIndex]?.total_sec || 0)}`,
            },
          },
        },
      },
    });
  } else {
    categoryChart.data.labels = labels;
    categoryChart.data.datasets[0].data = values;
    categoryChart.data.datasets[0].backgroundColor = colors;
    categoryChart.data.datasets[0].borderColor = surfaceColor;
    categoryChart.options.plugins.tooltip.callbacks.label = (item) =>
      ` ${item.label}: ${fmtDuration(categories[item.dataIndex]?.total_sec || 0)}`;
    categoryChart.update("none");
  }

  legendEl.innerHTML = categories
    .slice(0, 7)
    .map(
      (c) => `
      <div class="drill-row flex items-center justify-between gap-2" data-drill-category="${esc(c.category)}">
        <div class="flex items-center gap-2 min-w-0">
          <span class="w-2.5 h-2.5 rounded-sm shrink-0" style="background:${catColor(c.category)}"></span>
          <span class="truncate text-[var(--text)]">${esc(c.category)}</span>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <span class="font-mono text-[var(--text-secondary)]">${fmtDuration(c.total_sec)}</span>
          <span class="drill-arrow text-xs">&rarr;</span>
        </div>
      </div>
    `
    )
    .join("");
}

function renderBarList(containerId, items, labelKey, emptyText) {
  const el = document.getElementById(containerId);
  if (!el) return;
  if (!items.length) {
    el.innerHTML = `<p class="text-xs text-[var(--text-muted)] py-8 text-center">${emptyText}</p>`;
    return;
  }

  const maxSec = Math.max(...items.map((i) => i.total_sec), 1);
  el.innerHTML = items
    .map((item) => {
      const pct = Math.max(4, Math.round((item.total_sec / maxSec) * 100));
      const color = catColor(item.category);
      const labelVal = item[labelKey] || "";
      return `
        <div class="drill-row space-y-1.5" data-drill-query="${esc(labelVal)}">
          <div class="flex items-center justify-between text-xs gap-2">
            <span class="font-medium truncate text-[var(--text)]">${esc(labelVal)}</span>
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="font-mono text-[var(--text-secondary)]">${fmtDuration(item.total_sec)}</span>
              <span class="drill-arrow">&rarr;</span>
            </div>
          </div>
          <div class="mini-bar-track">
            <div class="mini-bar-fill" style="width:${pct}%; background:${color}"></div>
          </div>
        </div>
      `;
    })
    .join("");
}

/* =========================================================
   YOUTUBE INTEL RENDERERS
   ========================================================= */

function renderYouTubeChart(categories) {
  const canvas = document.getElementById("chart-yt-categories");
  const legendEl = document.getElementById("yt-category-legend");
  if (!canvas || !legendEl) return;

  if (!categories || !categories.length) {
    if (ytCategoryChart) {
      ytCategoryChart.destroy();
      ytCategoryChart = null;
    }
    legendEl.innerHTML = `<p class="text-[var(--text-muted)] py-2">No YouTube categories yet.</p>`;
    return;
  }

  const ctx = canvas.getContext("2d");
  const surfaceColor = getCssVar("--surface") || "#121215";
  const totalSec = categories.reduce((sum, c) => sum + (c.total_sec || 0), 0) || 1;
  const labels = categories.map((c) => c.category);
  const values = categories.map((c) => Math.max(0.1, Math.round((c.total_sec / 60) * 10) / 10));
  const colors = categories.map((c) => catColor(c.category));

  if (!ytCategoryChart) {
    ytCategoryChart = new Chart(ctx, {
      type: "doughnut",
      data: {
        labels,
        datasets: [
          {
            data: values,
            backgroundColor: colors,
            borderColor: surfaceColor,
            borderWidth: 2,
            hoverOffset: 5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "70%",
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (item) => {
                const sec = categories[item.dataIndex]?.total_sec || 0;
                const pct = Math.round((sec / totalSec) * 100);
                return ` ${item.label}: ${fmtDuration(sec)} (${pct}%)`;
              },
            },
          },
        },
      },
    });
  } else {
    ytCategoryChart.data.labels = labels;
    ytCategoryChart.data.datasets[0].data = values;
    ytCategoryChart.data.datasets[0].backgroundColor = colors;
    ytCategoryChart.data.datasets[0].borderColor = surfaceColor;
    ytCategoryChart.options.plugins.tooltip.callbacks.label = (item) => {
      const sec = categories[item.dataIndex]?.total_sec || 0;
      const pct = Math.round((sec / totalSec) * 100);
      return ` ${item.label}: ${fmtDuration(sec)} (${pct}%)`;
    };
    ytCategoryChart.update("none");
  }

  legendEl.innerHTML = categories
    .slice(0, 8)
    .map((c) => {
      const pct = Math.round(((c.total_sec || 0) / totalSec) * 100);
      return `
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="w-2.5 h-2.5 rounded-sm shrink-0" style="background:${catColor(c.category)}"></span>
            <span class="truncate text-[var(--text)]">${esc(c.category)}</span>
          </div>
          <span class="font-mono text-[var(--text-secondary)] shrink-0">${fmtDuration(c.total_sec)} <span class="text-[var(--text-muted)]">(${pct}%)</span></span>
        </div>
      `;
    })
    .join("");
}

function renderYouTubeChannels(channels) {
  const el = document.getElementById("list-yt-channels");
  if (!el || el.contains(document.activeElement)) return;

  if (!channels || !channels.length) {
    el.innerHTML = `<p class="text-xs text-[var(--text-muted)] py-8 text-center">Play a YouTube video to see top channels.</p>`;
    return;
  }

  const maxSec = Math.max(...channels.map((c) => c.watch_sec), 1);
  el.innerHTML = channels
    .slice(0, 8)
    .map((ch) => {
      const pct = Math.max(4, Math.round((ch.watch_sec / maxSec) * 100));
      const color = catColor(ch.category);
      const vidWord = ch.video_count === 1 ? "video" : "videos";
      const canOverride =
        ch.can_override !== false && ch.channel && ch.channel !== "Unknown Channel";
      const overrideControl = canOverride
        ? buildCategorySelect("channel", ch.channel, ch.category, {
            hasRule: Boolean(ch.has_rule),
          })
        : `<span class="tag-pill">${esc(ch.category)}</span>`;

      return `
        <div class="space-y-1.5">
          <div class="flex items-center justify-between text-xs gap-2">
            <div class="min-w-0 flex items-center gap-2">
              <span class="font-medium truncate text-[var(--text)]">${esc(ch.channel)}</span>
              <span class="font-mono text-[11px] text-[var(--text-muted)] shrink-0">${ch.video_count} ${vidWord}</span>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              ${overrideControl}
              <span class="font-mono text-[var(--text-secondary)] w-12 text-right">${fmtDuration(ch.watch_sec)}</span>
            </div>
          </div>
          <div class="mini-bar-track">
            <div class="mini-bar-fill" style="width:${pct}%; background:${color}"></div>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderYouTubeTable(videos) {
  const tbody = document.getElementById("table-youtube");
  if (!tbody || tbody.contains(document.activeElement)) return;

  const selectedCat = document.getElementById("yt-cat-filter")?.value || "all";
  const query = (document.getElementById("yt-search")?.value || "").trim().toLowerCase();

  const filtered = (videos || []).filter((v) => {
    if (selectedCat !== "all" && v.category !== selectedCat) return false;
    if (query) {
      const hay = `${v.title} ${v.channel} ${v.category}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    const emptyMsg =
      videos && videos.length
        ? "No videos match your filter."
        : "No YouTube playback recorded in this range. Ensure the extension is connected and play a video.";
    tbody.innerHTML = `
      <tr>
        <td colspan="4" class="text-center text-xs text-[var(--text-muted)] py-10">${emptyMsg}</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered
    .map((v) => {
      const shortBadge =
        v.content_type === "youtube_short"
          ? `<span class="tag-pill tag-danger ml-2" style="padding: 1px 6px; font-size: 10px;">SHORT</span>`
          : "";
      return `
        <tr>
          <td class="max-w-md">
            <div class="flex items-center min-w-0">
              <span class="font-medium truncate text-[var(--text)]">${esc(v.title || "Untitled Video")}</span>
              ${shortBadge}
            </div>
          </td>
          <td class="text-xs text-[var(--text-secondary)]">${esc(v.channel || "Unknown")}</td>
          <td>
            ${buildCategorySelect("content_id", v.content_id, v.category, {
              hasRule: Boolean(v.has_rule),
              ruleSource: v.rule_source || "",
            })}
          </td>
          <td class="text-right font-mono font-semibold whitespace-nowrap">${fmtDuration(v.watch_sec)}</td>
        </tr>
      `;
    })
    .join("");
}

function renderYouTubeSection(yt, videos) {
  const analytics = yt || {
    total_sec: 0,
    productive_sec: 0,
    recreational_sec: 0,
    longform_sec: 0,
    shorts_sec: 0,
    video_count: 0,
    longform_count: 0,
    shorts_count: 0,
    categories: [],
    channels: [],
  };

  const total = analytics.total_sec || 0;
  const prod = analytics.productive_sec || 0;
  const rec = analytics.recreational_sec || 0;
  const prodPct = total > 0 ? Math.round((prod / total) * 100) : 0;
  const recPct = total > 0 ? Math.round((rec / total) * 100) : 0;

  document.getElementById("yt-total-watch").textContent = `${fmtDuration(total)} watched`;
  document.getElementById("yt-kpi-total").textContent = fmtDuration(total);
  document.getElementById("yt-kpi-count").textContent = `${analytics.video_count || 0} videos watched`;
  document.getElementById("yt-kpi-prod").textContent = fmtDuration(prod);
  document.getElementById("yt-kpi-prod-pct").textContent = `${prodPct}% of YouTube time`;
  document.getElementById("yt-kpi-rec").textContent = fmtDuration(rec);
  document.getElementById("yt-kpi-rec-pct").textContent = `${recPct}% of YouTube time`;
  document.getElementById("yt-kpi-longform").textContent = fmtDuration(analytics.longform_sec || 0);
  document.getElementById("yt-kpi-shorts").textContent = `Shorts: ${fmtDuration(analytics.shorts_sec || 0)} (${analytics.shorts_count || 0})`;

  renderYouTubeChart(analytics.categories || []);
  renderYouTubeChannels(analytics.channels || []);
  renderYouTubeTable(videos || []);
}

/* =========================================================
   TIMELINE RENDERER
   ========================================================= */

function renderTimeline(items) {
  const tbody = document.getElementById("table-timeline");
  if (!tbody || tbody.contains(document.activeElement)) return;

  const q = (document.getElementById("timeline-search")?.value || "").trim().toLowerCase();
  const catFilter = document.getElementById("timeline-cat-filter")?.value || "all";

  const filtered = (items || []).filter((it) => {
    if (catFilter !== "all" && (it.category || "Other") !== catFilter) return false;
    if (q) {
      const hay = `${it.app_name} ${it.window_title} ${it.domain} ${it.page_title} ${it.content_title} ${it.content_channel} ${it.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="text-center text-xs text-[var(--text-muted)] py-10">
          No matching activity records.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered
    .map((it) => {
      let title = it.app_name;
      let subtitle = it.window_title || "";
      let matchType = "app";
      let pattern = it.app_name;

      if (it.content_id && it.content_title) {
        title = it.content_title;
        const kind = it.content_type === "youtube_short" ? "YouTube Short" : "YouTube";
        subtitle = `${it.content_channel || kind} • ${it.app_name}`;
        matchType = "content_id";
        pattern = it.content_id;
      } else if (it.domain) {
        title = it.domain;
        subtitle = it.page_title || it.app_name;
        matchType = "domain";
        pattern = it.domain;
      }

      const catCell = it.is_idle
        ? `<span class="tag-pill">Idle</span>`
        : buildCategorySelect(matchType, pattern, it.category);

      const liveTag =
        it.id === -1
          ? `<span class="tag-pill tag-focus ml-2" style="padding: 1px 6px; font-size: 10px;">LIVE</span>`
          : "";

      return `
        <tr>
          <td class="font-mono text-xs text-[var(--text-muted)] whitespace-nowrap">
            ${fmtTime(it.start_ts)} – ${fmtTime(it.end_ts)}
          </td>
          <td class="max-w-md">
            <div class="font-medium truncate text-[var(--text)]">${esc(title)}${liveTag}</div>
            <div class="text-xs text-[var(--text-muted)] truncate">${esc(subtitle)}</div>
          </td>
          <td>${catCell}</td>
          <td class="text-right font-mono text-xs text-[var(--text-muted)] whitespace-nowrap">
            ${fmtNum(it.mouse_clicks)}c / ${fmtNum(it.keypresses)}k
          </td>
          <td class="text-right font-mono font-semibold whitespace-nowrap">
            ${fmtDuration(it.duration_sec)}
          </td>
        </tr>
      `;
    })
    .join("");
}

/* =========================================================
   TRENDS RENDERERS
   ========================================================= */

function renderTrendsSummary(summary) {
  const s = summary || {};
  const windowDays = Number(s.window_days || currentTrendDays || 7);
  const totalProd = Number(s.total_productive_sec || 0);
  const avgDailyProd = Number(s.avg_daily_productive_sec || 0);
  const avgScore = Number(s.avg_focus_score || 0);
  const sessions = Number(s.deep_work_sessions || 0);
  const bestDay = s.best_day_date || "None yet";
  const bestDaySec = Number(s.best_day_productive_sec || 0);
  const peakLabel = s.peak_hour_label || "Not enough data";
  const peakSec = Number(s.peak_hour_productive_sec || 0);
  const peakPct = Number(s.peak_hour_focus_pct || 0);

  const subEl = document.getElementById("trend-daily-subtitle");
  if (subEl) subEl.textContent = `Last ${windowDays} days (minutes)`;

  const prodEl = document.getElementById("trend-kpi-prod");
  const prodMetaEl = document.getElementById("trend-kpi-prod-meta");
  if (prodEl) prodEl.textContent = fmtDuration(totalProd);
  if (prodMetaEl) prodMetaEl.textContent = `Avg ${fmtDuration(avgDailyProd)} / active day`;

  const scoreEl = document.getElementById("trend-kpi-score");
  const scoreMetaEl = document.getElementById("trend-kpi-score-meta");
  if (scoreEl) {
    scoreEl.textContent = `${avgScore} / 100`;
    scoreEl.style.color =
      avgScore >= 75 ? "var(--focus)" : avgScore >= 45 ? "var(--accent)" : "var(--leisure)";
  }
  if (scoreMetaEl) {
    const sessWord = sessions === 1 ? "session" : "sessions";
    scoreMetaEl.textContent = `${sessions} deep work ${sessWord} (15m+)`;
  }

  const bestEl = document.getElementById("trend-kpi-best-day");
  const bestMetaEl = document.getElementById("trend-kpi-best-meta");
  if (bestEl) bestEl.textContent = bestDay;
  if (bestMetaEl) {
    bestMetaEl.textContent =
      bestDaySec >= 60 ? `${fmtDuration(bestDaySec)} focused` : "No focus logged yet";
  }

  const peakEl = document.getElementById("trend-kpi-peak-hour");
  const peakMetaEl = document.getElementById("trend-kpi-peak-meta");
  const peakBadgeEl = document.getElementById("trend-hourly-peak-badge");
  if (peakEl) peakEl.textContent = peakLabel;
  if (peakMetaEl) {
    peakMetaEl.textContent =
      peakSec >= 60
        ? `${fmtDuration(peakSec)} focused • ${peakPct}% focus rate`
        : "Need at least 1m focused";
  }
  if (peakBadgeEl) {
    peakBadgeEl.textContent =
      peakSec >= 60 ? `Peak: ${peakLabel} (${peakPct}% focus)` : "Peak: Not enough data";
  }
}

function renderTrendsHourlyChart(hourly) {
  const canvas = document.getElementById("chart-trends-hourly");
  if (!canvas) return;

  latestTrendsHourly = Array.isArray(hourly) ? hourly : [];
  const labels = latestTrendsHourly.map((h) => h.label);
  const prod = latestTrendsHourly.map((h) => h.productive_min);
  const rec = latestTrendsHourly.map((h) => h.recreational_min);

  const gridColor = getCssVar("--chart-grid") || "rgba(255,255,255,0.06)";
  const tickColor = getCssVar("--chart-tick") || "#787883";
  const textColor = getCssVar("--text-secondary") || "#a1a1aa";

  const ctx = canvas.getContext("2d");
  if (!trendsHourlyChart) {
    trendsHourlyChart = new Chart(ctx, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Productive (min)",
            data: prod,
            backgroundColor: "#10b981",
            borderRadius: 4,
          },
          {
            label: "Recreational (min)",
            data: rec,
            backgroundColor: "#f59e0b",
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            ticks: { color: tickColor, autoSkip: false, maxRotation: 0 },
          },
          y: {
            stacked: true,
            grid: { color: gridColor },
            ticks: { color: tickColor },
          },
        },
        plugins: {
          legend: { labels: { color: textColor } },
          tooltip: {
            callbacks: {
              title: (items) => {
                const idx = items[0]?.dataIndex ?? 0;
                const row = latestTrendsHourly[idx];
                return row ? `${row.window} (${row.focus_pct}% focus)` : "";
              },
              label: (item) => ` ${item.dataset.label}: ${item.parsed.y} min`,
            },
          },
        },
      },
    });
  } else {
    trendsHourlyChart.data.labels = labels;
    trendsHourlyChart.data.datasets[0].data = prod;
    trendsHourlyChart.data.datasets[1].data = rec;
    trendsHourlyChart.update("none");
  }
}

/* =========================================================
   DATA FETCHING
   ========================================================= */

async function fetchStatus() {
  try {
    const res = await fetch("/api/status");
    const data = await res.json();
    isPaused = Boolean(data.paused);
    latestActivity = data.current_activity || null;

    if (lastPausedRendered !== isPaused) {
      lastPausedRendered = isPaused;
      const trackerEl = document.getElementById("status-tracker");
      const pauseBtn = document.getElementById("btn-pause");
      const liveDot = document.getElementById("live-dot");

      if (isPaused) {
        trackerEl.style.color = "var(--leisure)";
        trackerEl.innerHTML = `<span class="status-dot" style="background:var(--leisure)"></span>Paused`;
        pauseBtn.innerHTML = `<i data-lucide="play" class="w-3.5 h-3.5"></i><span>Resume Tracking</span>`;
        if (liveDot) {
          liveDot.className = "status-dot shrink-0";
          liveDot.style.background = "var(--leisure)";
        }
      } else {
        trackerEl.style.color = "var(--focus)";
        trackerEl.innerHTML = `<span class="status-dot live"></span>Active`;
        pauseBtn.innerHTML = `<i data-lucide="pause" class="w-3.5 h-3.5"></i><span>Pause Tracking</span>`;
        if (liveDot) {
          liveDot.className = "status-dot live shrink-0";
          liveDot.style.background = "";
        }
      }
      lucide.createIcons();
    }

    const extEl = document.getElementById("status-extension");
    const connectedCount = Number(data.connected_browsers || 0);
    if (data.extension_connected) {
      const label = connectedCount > 1 ? `Connected (${connectedCount})` : "Connected";
      extEl.style.color = "var(--focus)";
      extEl.innerHTML = `<span class="status-dot" style="background:var(--focus)"></span>${label}`;
    } else {
      extEl.style.color = "var(--text-muted)";
      extEl.innerHTML = `<span class="status-dot" style="background:var(--text-muted)"></span>Offline`;
    }

    const badge = document.getElementById("live-category-badge");
    const text = document.getElementById("live-activity-text");
    const act = latestActivity;

    if (isPaused) {
      badge.textContent = "Paused";
      badge.style.color = "var(--leisure)";
      badge.style.borderColor = "var(--leisure-border)";
      badge.style.backgroundColor = "var(--leisure-soft)";
      text.textContent = "Tracking is paused";
    } else if (act) {
      const color = act.is_idle ? "var(--text-muted)" : catColor(act.category);
      badge.textContent = act.is_idle ? "Idle" : act.category || "Other";
      badge.style.color = color;
      badge.style.borderColor = act.is_idle ? "var(--border-strong)" : `${color}66`;
      badge.style.backgroundColor = act.is_idle ? "var(--surface-2)" : `${color}1e`;

      if (act.is_idle) {
        text.textContent = `Idle (${fmtDuration(act.duration_sec)})`;
      } else if (act.content_title) {
        const formatTag = act.content_type === "youtube_short" ? "[Short] " : "";
        const ch = act.content_channel || "YouTube";
        text.textContent = `${formatTag}${act.content_title} • ${ch} (${fmtDuration(act.duration_sec)})`;
      } else if (act.domain) {
        text.textContent = `${act.domain}${act.page_title ? " — " + act.page_title : ""} (${fmtDuration(act.duration_sec)})`;
      } else {
        text.textContent = `${act.app_name}${act.window_title ? " — " + act.window_title : ""} (${fmtDuration(act.duration_sec)})`;
      }
    } else {
      badge.textContent = "Waiting";
      text.textContent = "Detecting foreground activity...";
    }

    if (data.focus_guard) renderFocusGuard(data.focus_guard);
    updatePhantomCadence(act);
    evaluateSprintDrift();
    renderSprintUI();
  } catch (err) {
    console.error(err);
  }
}

async function fetchSummary() {
  try {
    const res = await fetch(`/api/summary?range=${encodeURIComponent(currentRange)}`);
    const data = await res.json();
    syncAvailableCategories(data.available_categories);

    latestSummary = data;
    latestTimeline = data.timeline || [];
    latestVideos = data.videos || [];
    latestYoutube = data.youtube || null;

    renderKPIs(data.totals || {});
    if (data.focus_guard) renderFocusGuard(data.focus_guard);
    renderFocusInsights(data.insights || {});
    renderDayRibbon(latestTimeline);
    renderCategoryChart(data.categories || []);
    renderBarList("list-apps", data.apps || [], "app_name", "No app usage yet.");
    renderBarList("list-websites", data.websites || [], "domain", "Connect extension to track websites.");
    renderYouTubeSection(latestYoutube, latestVideos);
    renderTimeline(latestTimeline);
  } catch (err) {
    console.error(err);
  }
}

async function fetchTrends() {
  try {
    const res = await fetch(`/api/trends?days=${encodeURIComponent(currentTrendDays)}`);
    const data = await res.json();
    latestTrendsDays = data.days || [];

    renderTrendsSummary(data.summary || {});

    const ctx = document.getElementById("chart-trends").getContext("2d");
    const labels = latestTrendsDays.map((d) => d.date);
    const prod = latestTrendsDays.map((d) => d.productive_min);
    const rec = latestTrendsDays.map((d) => d.recreational_min);

    const gridColor = getCssVar("--chart-grid") || "rgba(255,255,255,0.06)";
    const tickColor = getCssVar("--chart-tick") || "#787883";
    const textColor = getCssVar("--text-secondary") || "#a1a1aa";

    if (!trendsChart) {
      trendsChart = new Chart(ctx, {
        type: "bar",
        data: {
          labels,
          datasets: [
            {
              label: "Productive (min)",
              data: prod,
              backgroundColor: "#10b981",
              borderRadius: 5,
            },
            {
              label: "Recreational (min)",
              data: rec,
              backgroundColor: "#f59e0b",
              borderRadius: 5,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            x: {
              stacked: true,
              grid: { display: false },
              ticks: { color: tickColor },
            },
            y: {
              stacked: true,
              grid: { color: gridColor },
              ticks: { color: tickColor },
            },
          },
          plugins: {
            legend: { labels: { color: textColor } },
            tooltip: {
              callbacks: {
                afterTitle: (items) => {
                  const idx = items[0]?.dataIndex ?? 0;
                  const row = latestTrendsDays[idx];
                  if (!row || !row.active_min) return "";
                  return `Focus: ${row.focus_pct}% • Score: ${row.focus_score}/100`;
                },
                label: (item) => ` ${item.dataset.label}: ${item.parsed.y} min`,
              },
            },
          },
        },
      });
    } else {
      trendsChart.data.labels = labels;
      trendsChart.data.datasets[0].data = prod;
      trendsChart.data.datasets[1].data = rec;
      trendsChart.update("none");
    }

    renderTrendsHourlyChart(data.hourly || []);
  } catch (err) {
    console.error(err);
  }
}

async function loadSettingsUI() {
  try {
    const res = await fetch("/api/settings");
    const s = await res.json();
    syncAvailableCategories(s.available_categories);

    document.getElementById("set-idle").value = s.idle_threshold_sec ?? 180;
    document.getElementById("set-cursor").checked = Boolean(s.track_ghost_cursor);
    document.getElementById("set-incognito").checked = Boolean(s.track_incognito);

    const guardToggle = document.getElementById("set-guard-enabled");
    const budgetInput = document.getElementById("set-budget-min");
    const streakInput = document.getElementById("set-streak-min");
    if (guardToggle) guardToggle.checked = s.focus_guard_enabled !== false;
    if (budgetInput) budgetInput.value = s.daily_recreational_budget_min ?? 45;
    if (streakInput) streakInput.value = s.distraction_streak_alert_min ?? 15;

    if (Array.isArray(s.default_productive_categories) && s.default_productive_categories.length) {
      defaultProductiveCats = s.default_productive_categories;
    }
    selectedProductiveCats = new Set(
      Array.isArray(s.productive_categories) ? s.productive_categories : defaultProductiveCats
    );
    renderProductiveCatsGrid();
  } catch (err) {
    console.error(err);
  }
}

async function togglePauseTracking() {
  await fetch("/api/pause", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paused: !isPaused }),
  });
  await fetchStatus();
  showToast(isPaused ? "Tracking paused" : "Tracking resumed");
}

async function handleAddRule() {
  const typeEl = document.getElementById("new-rule-type");
  const patEl = document.getElementById("new-rule-pattern");
  const catEl = document.getElementById("new-rule-category");
  const btn = document.getElementById("btn-add-rule");
  if (!typeEl || !patEl || !catEl) return;

  const matchType = typeEl.value;
  const pattern = patEl.value.trim();
  const category = catEl.value;

  if (!pattern) {
    showToast("Enter a target name, domain, channel, or video ID.", true);
    patEl.focus();
    return;
  }

  if (btn) btn.disabled = true;
  try {
    const res = await fetch("/api/rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ match_type: matchType, pattern, category }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Failed to add rule");
    patEl.value = "";
    const countNote = data.updated_rows > 0 ? ` (${data.updated_rows} updated)` : "";
    const typeLabel = (RULE_TYPE_META[matchType]?.label || matchType).toLowerCase();
    showToast(`Added ${typeLabel} rule: "${pattern}" → ${category}${countNote}`);
    await Promise.all([loadRulesUI(), fetchStatus(), fetchSummary()]);
  } catch (err) {
    showToast(err.message || "Could not add custom rule.", true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* =========================================================
   EVENT WIRING
   ========================================================= */

function setupEvents() {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  // Secret Phantom Protocol: 5x tap on sidebar logo
  document.getElementById("brand-trigger")?.addEventListener("click", () => {
    logoTapCount += 1;
    clearTimeout(logoTapTimer);
    if (logoTapCount >= 5) {
      logoTapCount = 0;
      triggerPhantomProtocol();
    } else {
      logoTapTimer = setTimeout(() => {
        logoTapCount = 0;
      }, 2200);
    }
  });

  document.getElementById("btn-theme")?.addEventListener("click", toggleTheme);
  document.getElementById("btn-export-receipt")?.addEventListener("click", generateFocusReceiptPNG);

  document.getElementById("btn-fg-settings")?.addEventListener("click", () => {
    switchView("settings");
    setTimeout(() => document.getElementById("set-budget-min")?.focus(), 50);
  });

  document.getElementById("btn-dismiss-alert")?.addEventListener("click", () => {
    const bannerEl = document.getElementById("focus-alert-banner");
    snoozedStatus = bannerEl?.dataset.status || "";
    alertSnoozedUntil = Date.now() + 10 * 60 * 1000;
    bannerEl?.classList.add("hidden");
    showToast("Focus Guard alert snoozed for 10 minutes");
  });

  document.querySelectorAll(".export-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      triggerExport(btn.dataset.exportScope || "activity", btn.dataset.exportFormat || "csv");
    });
  });

  document.querySelectorAll(".range-btn").forEach((btn) => {
    btn.addEventListener("click", () => setRange(btn.dataset.range));
  });

  document.querySelectorAll(".trend-days-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentTrendDays = parseInt(btn.dataset.days, 10) || 7;
      document.querySelectorAll(".trend-days-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      fetchTrends();
    });
  });

  document.getElementById("btn-pause")?.addEventListener("click", togglePauseTracking);

  // Ribbon hover + click drilldown
  const ribbonEl = document.getElementById("day-ribbon");
  ribbonEl?.addEventListener("mouseover", (e) => {
    const segEl = e.target.closest(".ribbon-seg");
    if (!segEl) return;
    const idx = parseInt(segEl.dataset.ribbonIdx, 10);
    if (!Number.isNaN(idx) && ribbonSegments[idx]) {
      updateRibbonInspector(ribbonSegments[idx]);
    }
  });
  ribbonEl?.addEventListener("mouseleave", () => updateRibbonInspector(null));
  ribbonEl?.addEventListener("click", (e) => {
    const segEl = e.target.closest(".ribbon-seg");
    if (!segEl) return;
    const idx = parseInt(segEl.dataset.ribbonIdx, 10);
    const seg = ribbonSegments[idx];
    if (!seg) return;
    const info = describeSlice(seg);
    drillToTimeline({ query: info.query, category: seg.is_idle ? "all" : seg.category || "all" });
  });

  // Click-to-drill-down from Overview lists & category legend
  document.addEventListener("click", (e) => {
    const drillEl = e.target.closest(".drill-row");
    if (!drillEl) return;
    if (drillEl.dataset.drillCategory) {
      drillToTimeline({ category: drillEl.dataset.drillCategory });
    } else if (drillEl.dataset.drillQuery) {
      drillToTimeline({ query: drillEl.dataset.drillQuery });
    }
  });

  // Timeline filters
  document.getElementById("timeline-search")?.addEventListener("input", () => {
    updateTimelineFilterChip();
    renderTimeline(latestTimeline);
  });
  document.getElementById("timeline-cat-filter")?.addEventListener("change", () => {
    updateTimelineFilterChip();
    renderTimeline(latestTimeline);
  });
  document.getElementById("btn-clear-timeline-filter")?.addEventListener("click", () => {
    const s = document.getElementById("timeline-search");
    const c = document.getElementById("timeline-cat-filter");
    if (s) s.value = "";
    if (c) c.value = "all";
    updateTimelineFilterChip();
    renderTimeline(latestTimeline);
  });

  // YouTube filters
  document.getElementById("yt-cat-filter")?.addEventListener("change", () => {
    renderYouTubeTable(latestVideos);
  });
  document.getElementById("yt-search")?.addEventListener("input", () => {
    renderYouTubeTable(latestVideos);
  });

  // Focus Sprint & Procedural Soundscape Popover
  const sprintBtn = document.getElementById("btn-sprint");
  const sprintPopover = document.getElementById("sprint-popover");
  sprintBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    sprintPopover?.classList.toggle("hidden");
    if (soundscape.mode === "off") drawIdleOscilloscope();
  });
  document.getElementById("btn-sprint-close")?.addEventListener("click", () => {
    sprintPopover?.classList.add("hidden");
  });

  document.getElementById("btn-open-nback")?.addEventListener("click", () => {
    sprintPopover?.classList.add("hidden");
    window.GhostFlowNBack?.open();
  });
  document.getElementById("btn-sprint-nback")?.addEventListener("click", () => {
    sprintPopover?.classList.add("hidden");
    window.GhostFlowNBack?.open();
  });

  document.querySelectorAll(".sprint-preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mins = parseInt(btn.dataset.mins, 10) || 25;
      document.querySelectorAll(".sprint-preset-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      pauseSprint();
      sprint.durationSec = mins * 60;
      sprint.remainingSec = sprint.durationSec;
      renderSprintUI();
    });
  });
  document.querySelectorAll(".sound-mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      setSoundscapeMode(btn.dataset.sound || "off");
    });
  });
  document.getElementById("soundscape-volume")?.addEventListener("input", (e) => {
    const pct = parseInt(e.target.value, 10) || 0;
    setSoundscapeVolume(pct / 100);
  });
  document.getElementById("btn-sprint-start")?.addEventListener("click", () => {
    if (sprint.running) {
      pauseSprint();
    } else {
      startSprint();
    }
  });
  document.getElementById("btn-sprint-reset")?.addEventListener("click", resetSprint);

  document.addEventListener("click", (e) => {
    if (
      sprintPopover &&
      !sprintPopover.classList.contains("hidden") &&
      !sprintPopover.contains(e.target) &&
      !sprintBtn?.contains(e.target)
    ) {
      sprintPopover.classList.add("hidden");
    }
  });

  // Command Palette
  document.getElementById("btn-cmd-palette")?.addEventListener("click", openCommandPalette);
  document.getElementById("cmd-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "cmd-backdrop") closeCommandPalette();
  });
  document.getElementById("cmd-input")?.addEventListener("input", () => {
    cmdSelectedIndex = 0;
    renderCommandList();
  });
  document.getElementById("cmd-list")?.addEventListener("click", (e) => {
    const item = e.target.closest(".cmd-item");
    if (!item) return;
    executeSelectedCommand(parseInt(item.dataset.cmdIdx, 10));
  });

  // Global keyboard shortcuts + secret "ghost" listener
document.addEventListener("keydown", (e) => {
    if (window.GhostFlowNBack?.isOpen()) {
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (cmdOpen) closeCommandPalette();
      else openCommandPalette();
      return;
    }

    if (cmdOpen) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeCommandPalette();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (cmdFiltered.length) {
          cmdSelectedIndex = (cmdSelectedIndex + 1) % cmdFiltered.length;
          renderCommandList();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (cmdFiltered.length) {
          cmdSelectedIndex = (cmdSelectedIndex - 1 + cmdFiltered.length) % cmdFiltered.length;
          renderCommandList();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        executeSelectedCommand();
      }
      return;
    }

    if (e.key === "Escape") {
      sprintPopover?.classList.add("hidden");
      return;
    }

    const tag = (e.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || e.ctrlKey || e.metaKey || e.altKey) {
      return;
    }

    if (e.key.length === 1 && /[a-z]/i.test(e.key)) {
      secretKeyBuffer = (secretKeyBuffer + e.key.toLowerCase()).slice(-5);
      if (secretKeyBuffer === "ghost") {
        secretKeyBuffer = "";
        e.preventDefault();
        triggerPhantomProtocol();
        return;
      }
    }

    const viewKeys = {
      "1": "dashboard",
      "2": "youtube",
      "3": "timeline",
      "4": "analytics",
      "5": "settings",
    };
    if (viewKeys[e.key]) {
      e.preventDefault();
      switchView(viewKeys[e.key]);
    } else if (e.key.toLowerCase() === "t") {
      e.preventDefault();
      toggleTheme();
    } else if (e.key.toLowerCase() === "w") {
      e.preventDefault();
      sprintPopover?.classList.add("hidden");
      window.GhostFlowNBack?.open();
    }
  });

  // Rules & Productive Categories in Settings
  document.getElementById("new-rule-type")?.addEventListener("change", (e) => {
    const patEl = document.getElementById("new-rule-pattern");
    const meta = RULE_TYPE_META[e.target.value];
    if (patEl && meta) patEl.placeholder = meta.placeholder;
  });

  document.getElementById("new-rule-pattern")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAddRule();
    }
  });

  document.getElementById("btn-add-rule")?.addEventListener("click", handleAddRule);
  document.getElementById("rules-type-filter")?.addEventListener("change", renderRulesTable);
  document.getElementById("rules-search")?.addEventListener("input", renderRulesTable);
  document.getElementById("rules-status-filter")?.addEventListener("change", renderRulesTable);

  document.getElementById("btn-export-rules")?.addEventListener("click", triggerRulePackExport);

  document.getElementById("btn-import-rules")?.addEventListener("click", () => {
    document.getElementById("rule-pack-file-input")?.click();
  });

  document.getElementById("rule-pack-file-input")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) handleRulePackFileSelect(file);
  });

  document.getElementById("btn-refresh-rule-audit")?.addEventListener("click", () => {
    loadRulesUI(true);
  });

  document.getElementById("btn-cancel-rule-import")?.addEventListener("click", closeRuleImportPreview);

  document.getElementById("btn-apply-rule-import")?.addEventListener("click", handleApplyRulePackImport);

  document.getElementById("productive-cats-grid")?.addEventListener("click", (e) => {
    const chip = e.target.closest(".prod-cat-chip");
    if (!chip) return;
    const cat = chip.dataset.category;
    if (!cat) return;
    if (selectedProductiveCats.has(cat)) {
      selectedProductiveCats.delete(cat);
    } else {
      selectedProductiveCats.add(cat);
    }
    renderProductiveCatsGrid();
  });

  document.getElementById("btn-reset-prod-cats")?.addEventListener("click", () => {
    selectedProductiveCats = new Set(defaultProductiveCats);
    renderProductiveCatsGrid();
    showToast("Defaults selected — click Apply & Recalculate History to save");
  });

  document.getElementById("btn-save-prod-cats")?.addEventListener("click", async () => {
    if (!selectedProductiveCats.size) {
      showToast("Select at least one productive category.", true);
      return;
    }
    const btn = document.getElementById("btn-save-prod-cats");
    if (btn) btn.disabled = true;
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productive_categories: Array.from(selectedProductiveCats),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not update categories");
      const countNote =
        data.recalculated_rows > 0 ? ` (${data.recalculated_rows} intervals recalculated)` : "";
      showToast(`Productive categories updated${countNote}`);
      await Promise.all([fetchStatus(), fetchSummary(), fetchTrends()]);
    } catch (err) {
      showToast(err.message || "Could not update productive categories.", true);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // Inline category override & reset across all views
  document.addEventListener("change", async (e) => {
    if (!e.target.classList.contains("cat-override")) return;
    const select = e.target;
    const matchType = select.dataset.matchType;
    const pattern = select.dataset.pattern;
    const category = select.value;

    select.disabled = true;
    try {
      const res = await fetch("/api/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ match_type: matchType, pattern, category }),
      });
      if (!res.ok) throw new Error("Failed to save rule");
      const data = await res.json();
      const targetLabel =
        matchType === "channel"
          ? `channel "${pattern}"`
          : matchType === "content_id"
          ? "video"
          : `${matchType} "${pattern}"`;
      const countNote = data.updated_rows > 0 ? ` (${data.updated_rows} updated)` : "";
      showToast(`Locked ${targetLabel} → ${category}${countNote}`);
      select.blur();
      const tasks = [fetchStatus(), fetchSummary()];
      if (currentView === "settings") tasks.push(loadRulesUI());
      await Promise.all(tasks);
    } catch {
      showToast("Could not save category rule.", true);
    } finally {
      select.disabled = false;
    }
  });

  document.addEventListener("click", async (e) => {
    const btn = e.target.closest(".rule-reset");
    if (!btn) return;
    const matchType = btn.dataset.matchType || "";
    const pattern = btn.dataset.pattern || "";
    if (!pattern) return;

    btn.disabled = true;
    try {
      const params = new URLSearchParams({ match_type: matchType, pattern });
      const res = await fetch(`/api/rules?${params.toString()}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to remove rule");
      const label =
        matchType === "channel"
          ? `channel "${pattern}"`
          : matchType === "content_id"
          ? "video"
          : `${matchType} "${pattern}"`;
      showToast(`Removed custom rule for ${label}`);
      btn.blur();
      const tasks = [fetchStatus(), fetchSummary()];
      if (currentView === "settings") tasks.push(loadRulesUI());
      await Promise.all(tasks);
    } catch {
      showToast("Could not remove custom rule.", true);
    } finally {
      btn.disabled = false;
    }
  });

  // Save settings
  document.getElementById("btn-save-settings")?.addEventListener("click", async () => {
    const payload = {
      idle_threshold_sec: Math.max(30, parseInt(document.getElementById("set-idle").value, 10) || 180),
      track_ghost_cursor: document.getElementById("set-cursor").checked,
      track_incognito: document.getElementById("set-incognito").checked,
      focus_guard_enabled: document.getElementById("set-guard-enabled")?.checked ?? true,
      daily_recreational_budget_min: Math.max(
        5,
        Math.min(720, parseInt(document.getElementById("set-budget-min")?.value, 10) || 45)
      ),
      distraction_streak_alert_min: Math.max(
        3,
        Math.min(180, parseInt(document.getElementById("set-streak-min")?.value, 10) || 15)
      ),
    };
    await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    alertSnoozedUntil = 0;
    snoozedStatus = "";
    const msg = document.getElementById("settings-msg");
    msg.classList.remove("hidden");
    setTimeout(() => msg.classList.add("hidden"), 2000);
    showToast("Settings saved");
    await Promise.all([fetchStatus(), fetchSummary()]);
  });

  document.getElementById("btn-create-snapshot")?.addEventListener("click", () => {
    handleCreateSnapshot();
  });

  document.getElementById("btn-refresh-snapshots")?.addEventListener("click", () => {
    loadSnapshotsUI(true);
  });

  document.getElementById("snapshot-note-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleCreateSnapshot();
    }
  });

  document.getElementById("table-snapshots")?.addEventListener("click", (e) => {
    const restoreBtn = e.target.closest("[data-snap-restore]");
    if (restoreBtn) {
      handleRestoreSnapshot(restoreBtn.dataset.snapRestore, restoreBtn);
      return;
    }
    const deleteBtn = e.target.closest("[data-snap-delete]");
    if (deleteBtn) {
      handleDeleteSnapshot(deleteBtn.dataset.snapDelete, deleteBtn);
    }
  });
  
  // Clear all data
  document.getElementById("btn-clear-data")?.addEventListener("click", async () => {
    if (!confirm("Delete all recorded activity history? This cannot be undone.")) return;
    await fetch("/api/data", { method: "DELETE" });
    showToast("Activity history cleared");
    fetchSummary();
    fetchTrends();
    if (currentView === "settings") loadRulesUI();
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const savedTheme = (() => {
    try {
      return localStorage.getItem("ghostflow_theme") || "dark";
    } catch {
      return "dark";
    }
  })();

  phantomUnlocked = (() => {
    try {
      return localStorage.getItem("ghostflow_phantom_unlocked") === "1" || savedTheme === "phantom";
    } catch {
      return false;
    }
  })();

  lucide.createIcons();
  applyTheme(savedTheme, true);
  populateCategoryFilters();
  populateNewRuleCategorySelect();
  renderSprintUI();
  renderSoundscapeUI();
  drawIdleOscilloscope();
  setupEvents();

  window.GhostFlowNBack?.init({
    showToast,
    onLaunchSprint: (mins) => {
      document.querySelectorAll(".sprint-preset-btn").forEach((b) => {
        b.classList.toggle("active", parseInt(b.dataset.mins, 10) === mins);
      });
      startSprint(mins);
      document.getElementById("sprint-popover")?.classList.remove("hidden");
    },
  });
  
  fetchStatus();
  fetchSummary();
  loadSettingsUI();
  loadRulesUI();
  loadSnapshotsUI();

  setInterval(() => {
    fetchStatus();
    fetchSummary();
    if (currentView === "analytics") fetchTrends();
  }, 3000);
});