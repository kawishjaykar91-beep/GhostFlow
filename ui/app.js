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
  Programming: "#6366f1",
  Education: "#10b981",
  Science: "#14b8a6",
  Technology: "#0ea5e9",
  Research: "#06b6d4",
  Productivity: "#3b82f6",
  "Creative Work": "#ec4899",
  "Exploration & Adventure": "#84cc16",
  Communication: "#a855f7",
  Music: "#d946ef",
  News: "#64748b",
  Entertainment: "#f59e0b",
  Gaming: "#ef4444",
  Other: "#71717a",
  Idle: "#3f3f46",
};

const RANGE_LABELS = {
  today: "Today",
  yesterday: "Yesterday",
  week: "7 Days",
  month: "30 Days",
  all: "All Time",
};

let currentRange = "today";
let currentView = "dashboard";
let isPaused = false;
let lastPausedRendered = null;
let latestTimeline = [];
let latestVideos = [];
let latestYoutube = null;
let categoryChart = null;
let ytCategoryChart = null;
let trendsChart = null;
let toastTimer = null;
let alertSnoozedUntil = 0;
let snoozedStatus = "";

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtDuration(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h === 0) return `${m}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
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

function showToast(message, isError = false) {
  let el = document.getElementById("ghostflow-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "ghostflow-toast";
    el.className =
      "fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl text-xs font-medium shadow-xl border backdrop-blur-md transition-opacity duration-200 pointer-events-none";
    document.body.appendChild(el);
  }

  el.textContent = message;
  el.style.opacity = "1";
  if (isError) {
    el.style.background = "rgba(127, 29, 29, 0.9)";
    el.style.borderColor = "rgba(248, 113, 113, 0.45)";
    el.style.color = "#fecaca";
  } else {
    el.style.background = "rgba(24, 24, 27, 0.92)";
    el.style.borderColor = "rgba(99, 102, 241, 0.45)";
    el.style.color = "#e4e4e7";
  }

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.style.opacity = "0";
  }, 2600);
}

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
  if (viewName === "analytics") fetchTrends();
  if (viewName === "settings") loadSettingsUI();
}

function syncAvailableCategories(serverCategories) {
  if (!Array.isArray(serverCategories) || !serverCategories.length) return;
  const merged = Array.from(new Set([...CATEGORIES, ...serverCategories.filter(Boolean)]));
  if (merged.length !== CATEGORIES.length) {
    CATEGORIES = merged;
    populateYouTubeFilter();
  }
}

function buildCategorySelect(matchType, pattern, selectedCat, opts = {}) {
  const { hasRule = false, ruleSource = "", compact = false } = opts;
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
  const borderCls = isDirectRule
    ? "border-indigo-500/60 bg-indigo-500/10"
    : "border-zinc-800 bg-zinc-900";
  const sizeCls = compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-1 text-xs";

  const resetBtn = isDirectRule
    ? `<button
        type="button"
        data-match-type="${esc(matchType)}"
        data-pattern="${esc(pattern)}"
        title="Remove custom ${esc(matchType)} rule"
        class="rule-reset inline-flex items-center justify-center w-5 h-5 rounded-md bg-zinc-900 hover:bg-red-500/20 border border-zinc-800 hover:border-red-500/40 text-zinc-400 hover:text-red-300 text-xs leading-none transition"
      >&times;</button>`
    : "";

  const inheritedTag =
    ruleSource === "channel"
      ? `<span title="Inherited from channel rule" class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 whitespace-nowrap">Channel</span>`
      : "";

  return `
    <div class="inline-flex items-center gap-1.5">
      <select
        data-match-type="${esc(matchType)}"
        data-pattern="${esc(pattern)}"
        class="cat-override ${borderCls} ${sizeCls} border rounded-md text-zinc-200 focus:outline-none focus:border-indigo-500 cursor-pointer"
      >
        ${options}
      </select>
      ${resetBtn}
      ${inheritedTag}
    </div>
  `;
}

function populateYouTubeFilter() {
  const filterEl = document.getElementById("yt-cat-filter");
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

function renderFocusInsights(ins) {
  const peakEl = document.getElementById("insight-peak-hour");
  const peakMetaEl = document.getElementById("insight-peak-meta");
  const streakEl = document.getElementById("insight-longest-streak");
  const streakMetaEl = document.getElementById("insight-streak-meta");
  const scoreEl = document.getElementById("insight-focus-score");
  const liveStreakEl = document.getElementById("insight-live-streak");
  const sessionsMetaEl = document.getElementById("insight-sessions-meta");

  if (!peakEl || !streakEl || !scoreEl) return;

  const data = ins || {};
  const peakSec = Number(data.peak_hour_productive_sec || 0);
  const longestSec = Number(data.longest_streak_sec || 0);
  const liveStreakSec = Number(data.current_focus_streak_sec || 0);
  const sessions = Number(data.deep_work_sessions || 0);
  const score = Number(data.focus_score || 0);

  if (peakSec >= 60 && data.peak_hour_label) {
    peakEl.textContent = data.peak_hour_label;
    peakMetaEl.textContent = `${fmtDuration(peakSec)} focused • ${data.peak_hour_focus_pct || 0}% focus rate`;
  } else {
    peakEl.textContent = "Not enough data";
    peakMetaEl.textContent = "Need at least 1m of focused work";
  }

  if (longestSec >= 60) {
    streakEl.textContent = fmtDuration(longestSec);
    const parts = [];
    if (data.longest_streak_window) parts.push(data.longest_streak_window);
    if (data.longest_streak_category) parts.push(data.longest_streak_category);
    streakMetaEl.textContent = parts.length ? parts.join(" • ") : "Uninterrupted productive stretch";
  } else {
    streakEl.textContent = longestSec > 0 ? fmtDuration(longestSec) : "0m";
    streakMetaEl.textContent = "No focus streak recorded yet";
  }

  scoreEl.textContent = `${score} / 100`;
  scoreEl.className = "text-xl font-semibold tracking-tight ";
  if (score >= 75) {
    scoreEl.className += "text-emerald-400";
  } else if (score >= 45) {
    scoreEl.className += "text-sky-400";
  } else {
    scoreEl.className += "text-amber-400";
  }

  if (liveStreakEl) {
    if (liveStreakSec >= 60) {
      liveStreakEl.textContent = `• Live: ${fmtDuration(liveStreakSec)}`;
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
    barEl.className = "h-full rounded-full transition-all duration-300 ";
    if (!fg.enabled) {
      barEl.className += "bg-zinc-600";
    } else if (status === "exceeded") {
      barEl.className += "bg-rose-500";
    } else if (status === "streak_alert" || status === "warning") {
      barEl.className += "bg-amber-400";
    } else {
      barEl.className += "bg-emerald-500";
    }
  }

  if (pillEl) {
    const styles = {
      disabled: {
        label: "Disabled",
        cls: "bg-zinc-800 text-zinc-400 border-zinc-700",
      },
      exceeded: {
        label: "Over Budget",
        cls: "bg-rose-500/15 text-rose-400 border-rose-500/35",
      },
      streak_alert: {
        label: "Off-Task Streak",
        cls: "bg-amber-500/15 text-amber-300 border-amber-500/35",
      },
      warning: {
        label: "Near Limit",
        cls: "bg-amber-500/15 text-amber-300 border-amber-500/35",
      },
      ok: {
        label: "On Track",
        cls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
      },
    };
    const st = styles[status] || styles.ok;
    pillEl.textContent = st.label;
    pillEl.className = `px-2 py-0.5 rounded-full text-[11px] font-medium border ${st.cls}`;
  }

  if (cardEl) {
    cardEl.style.borderColor =
      fg.enabled && status === "exceeded"
        ? "rgba(244, 63, 94, 0.45)"
        : fg.enabled && (status === "streak_alert" || status === "warning")
        ? "rgba(245, 158, 11, 0.4)"
        : "";
  }

  if (msgEl) {
    msgEl.textContent = fg.message || "";
  }
  if (streakEl) {
    const streakText = fg.streak_sec > 0 ? fmtDuration(fg.streak_sec) : "0m";
    streakEl.textContent = `Off-task streak: ${streakText} / ${fg.streak_threshold_min}m`;
    streakEl.className = fg.streak_alert
      ? "tabular-nums text-amber-300 font-medium"
      : "tabular-nums";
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
  bannerEl.classList.remove("hidden");

  if (status === "exceeded") {
    bannerEl.className =
      "rounded-2xl border px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 transition bg-rose-500/10 border-rose-500/35";
    bannerIcon.className =
      "w-8 h-8 rounded-xl flex items-center justify-center shrink-0 bg-rose-500/20 text-rose-400";
    bannerTitle.className = "text-xs font-semibold uppercase tracking-wider text-rose-400";
    bannerTitle.textContent = "Daily Leisure Budget Exceeded";
  } else if (status === "streak_alert") {
    bannerEl.className =
      "rounded-2xl border px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 transition bg-amber-500/10 border-amber-500/35";
    bannerIcon.className =
      "w-8 h-8 rounded-xl flex items-center justify-center shrink-0 bg-amber-500/20 text-amber-300";
    bannerTitle.className = "text-xs font-semibold uppercase tracking-wider text-amber-300";
    bannerTitle.textContent = "Distraction Streak Alert";
  } else {
    bannerEl.className =
      "rounded-2xl border px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 transition bg-amber-500/10 border-amber-500/30";
    bannerIcon.className =
      "w-8 h-8 rounded-xl flex items-center justify-center shrink-0 bg-amber-500/15 text-amber-300";
    bannerTitle.className = "text-xs font-semibold uppercase tracking-wider text-amber-300";
    bannerTitle.textContent = "Approaching Daily Leisure Limit";
  }

  bannerText.textContent = fg.message || "";
}

async function fetchStatus() {
  try {
    const res = await fetch("/api/status");
    const data = await res.json();
    isPaused = Boolean(data.paused);

    if (lastPausedRendered !== isPaused) {
      lastPausedRendered = isPaused;
      const trackerEl = document.getElementById("status-tracker");
      const pauseBtn = document.getElementById("btn-pause");

      if (isPaused) {
        trackerEl.className = "flex items-center gap-1.5 text-amber-400 font-medium";
        trackerEl.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-400"></span>Paused`;
        pauseBtn.innerHTML = `<i data-lucide="play" class="w-3.5 h-3.5"></i><span>Resume Tracking</span>`;
      } else {
        trackerEl.className = "flex items-center gap-1.5 text-emerald-400 font-medium";
        trackerEl.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-400 pulse-dot"></span>Active`;
        pauseBtn.innerHTML = `<i data-lucide="pause" class="w-3.5 h-3.5"></i><span>Pause Tracking</span>`;
      }
      lucide.createIcons();
    }

    const extEl = document.getElementById("status-extension");
    const connectedCount = Number(data.connected_browsers || 0);
    if (data.extension_connected) {
      const label = connectedCount > 1 ? `Connected (${connectedCount})` : "Connected";
      extEl.className = "flex items-center gap-1.5 text-emerald-400 font-medium";
      extEl.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-400"></span>${label}`;
    } else {
      extEl.className = "flex items-center gap-1.5 text-zinc-500 font-medium";
      extEl.innerHTML = `<span class="w-2 h-2 rounded-full bg-zinc-600"></span>Offline`;
    }

    const badge = document.getElementById("live-category-badge");
    const text = document.getElementById("live-activity-text");
    const act = data.current_activity;

    if (isPaused) {
      badge.textContent = "Paused";
      badge.style.color = "#fbbf24";
      badge.style.borderColor = "rgba(251, 191, 36, 0.35)";
      badge.style.backgroundColor = "rgba(251, 191, 36, 0.12)";
      text.textContent = "Tracking is paused";
    } else if (act) {
      const color = catColor(act.category);
      badge.textContent = act.category || "Other";
      badge.style.color = color;
      badge.style.borderColor = `${color}55`;
      badge.style.backgroundColor = `${color}22`;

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

    if (data.focus_guard) {
      renderFocusGuard(data.focus_guard);
    }
  } catch (err) {
    console.error(err);
  }
}

function renderKPIs(totals) {
  const active = totals.active_sec || 0;
  const idle = totals.idle_sec || 0;
  const prod = totals.productive_sec || 0;
  const rec = totals.recreational_sec || 0;

  const prodPct = active > 0 ? Math.round((prod / active) * 100) : 0;
  const recPct = active > 0 ? Math.round((rec / active) * 100) : 0;

  document.getElementById("kpi-active").textContent = fmtDuration(active);
  document.getElementById("kpi-idle").textContent = `Idle: ${fmtDuration(idle)}`;
  document.getElementById("kpi-productive").textContent = fmtDuration(prod);
  document.getElementById("kpi-prod-pct").textContent = `${prodPct}% of active time`;
  document.getElementById("kpi-recreational").textContent = fmtDuration(rec);
  document.getElementById("kpi-rec-pct").textContent = `${recPct}% of active time`;
  document.getElementById("kpi-clicks").textContent = `${fmtNum(totals.total_clicks)} clicks`;
  document.getElementById("kpi-keys").textContent = `${fmtNum(totals.total_keypresses)} keypresses`;
}

function renderCategoryChart(categories) {
  const ctx = document.getElementById("chart-categories").getContext("2d");
  const legendEl = document.getElementById("category-legend");

  if (!categories.length) {
    if (categoryChart) {
      categoryChart.destroy();
      categoryChart = null;
    }
    legendEl.innerHTML = `<p class="text-zinc-500 text-center py-2">No activity recorded yet.</p>`;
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
            borderWidth: 0,
            hoverOffset: 6,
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
              label: (item) => ` ${item.label}: ${fmtDuration(categories[item.dataIndex].total_sec)}`,
            },
          },
        },
      },
    });
  } else {
    categoryChart.data.labels = labels;
    categoryChart.data.datasets[0].data = values;
    categoryChart.data.datasets[0].backgroundColor = colors;
    categoryChart.options.plugins.tooltip.callbacks.label = (item) =>
      ` ${item.label}: ${fmtDuration(categories[item.dataIndex]?.total_sec || 0)}`;
    categoryChart.update("none");
  }

  legendEl.innerHTML = categories
    .slice(0, 7)
    .map(
      (c) => `
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2 min-w-0">
          <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${catColor(c.category)}"></span>
          <span class="text-zinc-300 truncate">${esc(c.category)}</span>
        </div>
        <span class="text-zinc-400 font-medium">${fmtDuration(c.total_sec)}</span>
      </div>
    `
    )
    .join("");
}

function renderBarList(containerId, items, labelKey, emptyText) {
  const el = document.getElementById(containerId);
  if (!items.length) {
    el.innerHTML = `<p class="text-xs text-zinc-500 py-8 text-center">${emptyText}</p>`;
    return;
  }

  const maxSec = Math.max(...items.map((i) => i.total_sec), 1);
  el.innerHTML = items
    .map((item) => {
      const pct = Math.max(4, Math.round((item.total_sec / maxSec) * 100));
      const color = catColor(item.category);
      return `
        <div class="space-y-1.5">
          <div class="flex items-center justify-between text-xs gap-2">
            <span class="text-zinc-200 font-medium truncate">${esc(item[labelKey])}</span>
            <span class="text-zinc-400 shrink-0">${fmtDuration(item.total_sec)}</span>
          </div>
          <div class="h-1.5 w-full bg-zinc-900 rounded-full overflow-hidden">
            <div class="h-full rounded-full transition-all duration-300" style="width:${pct}%; background:${color}"></div>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderYouTubeChart(categories) {
  const canvas = document.getElementById("chart-yt-categories");
  const legendEl = document.getElementById("yt-category-legend");
  if (!canvas || !legendEl) return;

  if (!categories || !categories.length) {
    if (ytCategoryChart) {
      ytCategoryChart.destroy();
      ytCategoryChart = null;
    }
    legendEl.innerHTML = `<p class="text-zinc-500 py-2">No YouTube categories yet.</p>`;
    return;
  }

  const ctx = canvas.getContext("2d");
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
            borderWidth: 0,
            hoverOffset: 6,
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
            <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${catColor(c.category)}"></span>
            <span class="text-zinc-300 truncate">${esc(c.category)}</span>
          </div>
          <span class="text-zinc-400 font-medium shrink-0">${fmtDuration(c.total_sec)} <span class="text-zinc-500">(${pct}%)</span></span>
        </div>
      `;
    })
    .join("");
}

function renderYouTubeChannels(channels) {
  const el = document.getElementById("list-yt-channels");
  if (!el || el.contains(document.activeElement)) return;

  if (!channels || !channels.length) {
    el.innerHTML = `<p class="text-xs text-zinc-500 py-8 text-center">Play a YouTube video to see top channels.</p>`;
    return;
  }

  const maxSec = Math.max(...channels.map((c) => c.watch_sec), 1);
  el.innerHTML = channels
    .slice(0, 8)
    .map((ch) => {
      const pct = Math.max(4, Math.round((ch.watch_sec / maxSec) * 100));
      const color = catColor(ch.category);
      const vidWord = ch.video_count === 1 ? "video" : "videos";
      const canOverride = ch.can_override !== false && ch.channel && ch.channel !== "Unknown Channel";
      const overrideControl = canOverride
        ? buildCategorySelect("channel", ch.channel, ch.category, {
            hasRule: Boolean(ch.has_rule),
            compact: true,
          })
        : `<span class="text-[11px] text-zinc-500 px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800">${esc(ch.category)}</span>`;

      return `
        <div class="space-y-1.5">
          <div class="flex items-center justify-between text-xs gap-2">
            <div class="min-w-0 flex items-center gap-2">
              <span class="text-zinc-200 font-medium truncate">${esc(ch.channel)}</span>
              <span class="text-[11px] text-zinc-500 shrink-0">${ch.video_count} ${vidWord}</span>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              ${overrideControl}
              <span class="text-zinc-400 w-12 text-right tabular-nums">${fmtDuration(ch.watch_sec)}</span>
            </div>
          </div>
          <div class="h-1.5 w-full bg-zinc-900 rounded-full overflow-hidden">
            <div class="h-full rounded-full transition-all duration-300" style="width:${pct}%; background:${color}"></div>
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
    const emptyMsg = videos && videos.length
      ? "No videos match your filter."
      : "No YouTube playback recorded in this range. Reload the extension, refresh your YouTube tab, and play a video.";
    tbody.innerHTML = `
      <tr>
        <td colspan="4" class="px-5 py-10 text-center text-xs text-zinc-500">
          ${emptyMsg}
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered
    .map((v) => {
      const shortBadge =
        v.content_type === "youtube_short"
          ? `<span class="ml-2 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase bg-rose-500/15 text-rose-400 border border-rose-500/30">Short</span>`
          : "";
      return `
        <tr class="hover:bg-zinc-900/40 transition">
          <td class="px-5 py-3.5 max-w-md">
            <div class="flex items-center min-w-0">
              <p class="text-zinc-100 font-medium truncate">${esc(v.title || "Untitled Video")}</p>
              ${shortBadge}
            </div>
          </td>
          <td class="px-5 py-3.5 text-zinc-400 text-xs">${esc(v.channel || "Unknown")}</td>
          <td class="px-5 py-3.5">
            ${buildCategorySelect("content_id", v.content_id, v.category, {
              hasRule: Boolean(v.has_rule),
              ruleSource: v.rule_source || "",
            })}
          </td>
          <td class="px-5 py-3.5 text-right font-medium text-zinc-200 whitespace-nowrap">${fmtDuration(v.watch_sec)}</td>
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

function renderTimeline(items) {
  const tbody = document.getElementById("table-timeline");
  if (tbody.contains(document.activeElement)) return;

  const q = (document.getElementById("timeline-search").value || "").trim().toLowerCase();
  const filtered = q
    ? items.filter((it) => {
        const hay = `${it.app_name} ${it.window_title} ${it.domain} ${it.page_title} ${it.content_title} ${it.content_channel} ${it.category}`.toLowerCase();
        return hay.includes(q);
      })
    : items;

  if (!filtered.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="px-5 py-10 text-center text-xs text-zinc-500">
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
        ? `<span class="px-2 py-0.5 rounded-md text-xs bg-zinc-800 text-zinc-400">Idle</span>`
        : buildCategorySelect(matchType, pattern, it.category);

      const liveTag = it.id === -1 ? `<span class="ml-2 text-[10px] uppercase text-emerald-400 font-semibold">Live</span>` : "";

      return `
        <tr class="hover:bg-zinc-900/40 transition">
          <td class="px-5 py-3 text-xs text-zinc-400 whitespace-nowrap">
            ${fmtTime(it.start_ts)} – ${fmtTime(it.end_ts)}
          </td>
          <td class="px-5 py-3 max-w-md">
            <div class="text-zinc-100 font-medium truncate">${esc(title)}${liveTag}</div>
            <div class="text-xs text-zinc-500 truncate">${esc(subtitle)}</div>
          </td>
          <td class="px-5 py-3">${catCell}</td>
          <td class="px-5 py-3 text-right text-xs text-zinc-400 whitespace-nowrap">
            ${fmtNum(it.mouse_clicks)}c / ${fmtNum(it.keypresses)}k
          </td>
          <td class="px-5 py-3 text-right font-medium text-zinc-200 whitespace-nowrap">
            ${fmtDuration(it.duration_sec)}
          </td>
        </tr>
      `;
    })
    .join("");
}

async function fetchSummary() {
  try {
    const res = await fetch(`/api/summary?range=${encodeURIComponent(currentRange)}`);
    const data = await res.json();
    syncAvailableCategories(data.available_categories);

    latestTimeline = data.timeline || [];
    latestVideos = data.videos || [];
    latestYoutube = data.youtube || null;

    renderKPIs(data.totals || {});
    if (data.focus_guard) {
      renderFocusGuard(data.focus_guard);
    }
    renderFocusInsights(data.insights || {});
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
    const res = await fetch("/api/trends?days=7");
    const data = await res.json();
    const days = data.days || [];

    const ctx = document.getElementById("chart-trends").getContext("2d");
    const labels = days.map((d) => d.date);
    const prod = days.map((d) => d.productive_min);
    const rec = days.map((d) => d.recreational_min);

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
              borderRadius: 6,
            },
            {
              label: "Recreational (min)",
              data: rec,
              backgroundColor: "#f59e0b",
              borderRadius: 6,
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
              ticks: { color: "#a1a1aa" },
            },
            y: {
              stacked: true,
              grid: { color: "rgba(63, 63, 70, 0.35)" },
              ticks: { color: "#a1a1aa" },
            },
          },
          plugins: {
            legend: {
              labels: { color: "#d4d4d8" },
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
  } catch (err) {
    console.error(err);
  }
}

async function loadSettingsUI() {
  try {
    const res = await fetch("/api/settings");
    const s = await res.json();
    document.getElementById("set-idle").value = s.idle_threshold_sec ?? 180;
    document.getElementById("set-cursor").checked = Boolean(s.track_ghost_cursor);
    document.getElementById("set-incognito").checked = Boolean(s.track_incognito);

    const guardToggle = document.getElementById("set-guard-enabled");
    const budgetInput = document.getElementById("set-budget-min");
    const streakInput = document.getElementById("set-streak-min");
    if (guardToggle) guardToggle.checked = s.focus_guard_enabled !== false;
    if (budgetInput) budgetInput.value = s.daily_recreational_budget_min ?? 45;
    if (streakInput) streakInput.value = s.distraction_streak_alert_min ?? 15;
  } catch (err) {
    console.error(err);
  }
}

function setupEvents() {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchView(btn.dataset.view);
    });
  });

  document.getElementById("btn-fg-settings")?.addEventListener("click", () => {
    switchView("settings");
    setTimeout(() => {
      document.getElementById("set-budget-min")?.focus();
    }, 50);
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
      const scope = btn.dataset.exportScope || "activity";
      const fmt = btn.dataset.exportFormat || "csv";
      triggerExport(scope, fmt);
    });
  });

  document.querySelectorAll(".range-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentRange = btn.dataset.range;
      document.querySelectorAll(".range-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      fetchSummary();
    });
  });

  document.getElementById("btn-pause").addEventListener("click", async () => {
    await fetch("/api/pause", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paused: !isPaused }),
    });
    fetchStatus();
  });

  document.getElementById("timeline-search").addEventListener("input", () => {
    renderTimeline(latestTimeline);
  });

  document.getElementById("yt-cat-filter").addEventListener("change", () => {
    renderYouTubeTable(latestVideos);
  });

  document.getElementById("yt-search").addEventListener("input", () => {
    renderYouTubeTable(latestVideos);
  });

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
      const countNote =
        data.updated_rows > 0 ? ` (${data.updated_rows} updated)` : "";
      showToast(`Locked ${targetLabel} → ${category}${countNote}`);
      select.blur();
      await Promise.all([fetchStatus(), fetchSummary()]);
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
      const res = await fetch(`/api/rules?${params.toString()}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to remove rule");
      const label = matchType === "channel" ? `channel "${pattern}"` : "video";
      showToast(`Removed custom rule for ${label}`);
      btn.blur();
      await Promise.all([fetchStatus(), fetchSummary()]);
    } catch {
      showToast("Could not remove custom rule.", true);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("btn-save-settings").addEventListener("click", async () => {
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
    await Promise.all([fetchStatus(), fetchSummary()]);
  });

  document.getElementById("btn-clear-data").addEventListener("click", async () => {
    if (!confirm("Delete all recorded activity history? This cannot be undone.")) return;
    await fetch("/api/data", { method: "DELETE" });
    fetchSummary();
    fetchTrends();
  });
}

document.addEventListener("DOMContentLoaded", () => {
  lucide.createIcons();
  populateYouTubeFilter();
  setupEvents();
  fetchStatus();
  fetchSummary();
  loadSettingsUI();

  setInterval(() => {
    fetchStatus();
    fetchSummary();
    if (currentView === "analytics") fetchTrends();
  }, 3000);
});