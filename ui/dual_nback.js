(function () {
  const OUTER_CELLS = [0, 1, 2, 3, 5, 6, 7, 8];
  const LETTERS = ["C", "H", "K", "L", "Q", "R", "S", "T"];
  const LETTER_FREQS = {
    C: 261.63,
    H: 293.66,
    K: 329.63,
    L: 392.0,
    Q: 440.0,
    R: 493.88,
    S: 523.25,
    T: 587.33,
  };
  const TOTAL_TRIALS = 24;
  const TRIAL_MS = 2500;
  const STIMULUS_MS = 760;
  const COUNTDOWN_STEP_MS = 650;
  const AUDIO_MODES = ["voice_tone", "tone_only", "visual_silent"];
  const AUDIO_MODE_LABELS = {
    voice_tone: "Voice + Tone",
    tone_only: "Tone Only",
    visual_silent: "Silent Visual",
  };

  let callbacks = {
    onLaunchSprint: null,
    showToast: null,
  };

  let audioCtx = null;
  let curveChart = null;
  let rafId = null;
  let stepTimer = null;
  let resizeObserver = null;
  let initialized = false;

  const state = {
    open: false,
    phase: "idle",
    nLevel: 2,
    audioModeIdx: 0,
    countdownValue: 3,
    countdownStartMs: 0,
    sequence: [],
    trialIndex: -1,
    trialStartMs: 0,
    sessionStartEpoch: 0,
    sessionStartPerf: 0,
    posHits: 0,
    posMisses: 0,
    posFalseAlarms: 0,
    audioHits: 0,
    audioMisses: 0,
    audioFalseAlarms: 0,
    reactionTimes: [],
    currentStreak: 0,
    maxStreak: 0,
    lastSessionId: null,
    lastResult: null,
    stats: null,
    feedbacks: [],
    wavePulseStartMs: 0,
    activeLetterLabel: "",
  };

  function escHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function cssVar(name, fallback) {
    const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  }

  function notify(message, isError = false) {
    if (typeof callbacks.showToast === "function") {
      callbacks.showToast(message, isError);
    }
  }

  function getAudioMode() {
    return AUDIO_MODES[state.audioModeIdx] || "voice_tone";
  }

  function ensureAudioContext() {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    if (!audioCtx) {
      audioCtx = new AudioCtor();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, durationSec = 0.24, gainPeak = 0.14, type = "triangle") {
    const ctx = ensureAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const harmonic = ctx.createOscillator();
    const gain = ctx.createGain();
    const harmGain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    harmonic.type = "sine";
    harmonic.frequency.setValueAtTime(freq * 2, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    harmGain.gain.setValueAtTime(0.0001, now);
    harmGain.gain.exponentialRampToValueAtTime(gainPeak * 0.28, now + 0.015);
    harmGain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec * 0.7);

    osc.connect(gain);
    harmonic.connect(harmGain);
    gain.connect(ctx.destination);
    harmGain.connect(ctx.destination);

    osc.start(now);
    harmonic.start(now);
    osc.stop(now + durationSec + 0.03);
    harmonic.stop(now + durationSec + 0.03);
  }

  function playFeedbackCue(kind) {
    if (getAudioMode() === "visual_silent") return;
    if (kind === "hit") {
      playTone(659.25, 0.11, 0.08, "sine");
    } else if (kind === "false_alarm") {
      playTone(174.61, 0.16, 0.09, "sawtooth");
    } else if (kind === "countdown") {
      playTone(440.0, 0.09, 0.07, "sine");
    } else if (kind === "complete") {
      playTone(523.25, 0.14, 0.09, "sine");
      setTimeout(() => playTone(659.25, 0.16, 0.09, "sine"), 110);
      setTimeout(() => playTone(783.99, 0.24, 0.11, "sine"), 220);
    }
  }

  function speakLetter(letter) {
    const mode = getAudioMode();
    if (mode === "visual_silent") return;

    const freq = LETTER_FREQS[letter] || 392.0;
    if (mode === "tone_only") {
      playTone(freq, 0.34, 0.16, "triangle");
      return;
    }

    playTone(freq, 0.22, 0.08, "sine");
    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(letter.toLowerCase());
        utter.lang = "en-US";
        utter.rate = 1.18;
        utter.pitch = 1.02;
        utter.volume = 0.92;
        window.speechSynthesis.speak(utter);
      } catch (err) {
        playTone(freq, 0.34, 0.15, "triangle");
      }
    } else {
      playTone(freq, 0.34, 0.15, "triangle");
    }
  }

  function stopSpeech() {
    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (err) {}
    }
  }

  function pickRandomExcluding(pool, excluded) {
    const filtered = pool.filter((item) => item !== excluded);
    return filtered[Math.floor(Math.random() * filtered.length)];
  }

  function shuffleArray(arr) {
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function buildSequence(nLevel) {
    const activeIndices = [];
    for (let i = nLevel; i < TOTAL_TRIALS; i += 1) {
      activeIndices.push(i);
    }

    const targetCount = Math.max(5, Math.round(activeIndices.length * 0.3));
    const posTargets = new Set(shuffleArray([...activeIndices]).slice(0, targetCount));
    const audioTargets = new Set(shuffleArray([...activeIndices]).slice(0, targetCount));

    let dualMatches = 0;
    for (const idx of posTargets) {
      if (audioTargets.has(idx)) dualMatches += 1;
    }
    if (dualMatches === 0 && posTargets.size > 0 && audioTargets.size > 0) {
      const forcedIdx = Array.from(posTargets)[0];
      const toRemove = Array.from(audioTargets).find((idx) => !posTargets.has(idx));
      if (toRemove !== undefined) {
        audioTargets.delete(toRemove);
        audioTargets.add(forcedIdx);
      }
    }

    const seq = [];
    for (let i = 0; i < TOTAL_TRIALS; i += 1) {
      let pos;
      let letter;
      if (i < nLevel) {
        pos = OUTER_CELLS[Math.floor(Math.random() * OUTER_CELLS.length)];
        letter = LETTERS[Math.floor(Math.random() * LETTERS.length)];
      } else {
        const ref = seq[i - nLevel];
        pos = posTargets.has(i) ? ref.pos : pickRandomExcluding(OUTER_CELLS, ref.pos);
        letter = audioTargets.has(i) ? ref.letter : pickRandomExcluding(LETTERS, ref.letter);
      }

      seq.push({
        index: i,
        pos,
        letter,
        isPosTarget: i >= nLevel && pos === seq[i - nLevel].pos,
        isAudioTarget: i >= nLevel && letter === seq[i - nLevel].letter,
        posResponded: false,
        audioResponded: false,
        posOutcome: null,
        audioOutcome: null,
      });
    }

    return seq;
  }

  function pushFeedback(channel, kind) {
    state.feedbacks.push({
      channel,
      kind,
      at: performance.now(),
    });
    if (state.feedbacks.length > 8) {
      state.feedbacks.shift();
    }
  }

  function flashButton(btnId, kind) {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    btn.classList.remove("nback-flash-hit", "nback-flash-miss", "nback-flash-fa");
    void btn.offsetWidth;
    if (kind === "hit") btn.classList.add("nback-flash-hit");
    if (kind === "false_alarm") btn.classList.add("nback-flash-fa");
    if (kind === "miss") btn.classList.add("nback-flash-miss");
    setTimeout(() => {
      btn.classList.remove("nback-flash-hit", "nback-flash-miss", "nback-flash-fa");
    }, 340);
  }

  function computeLiveAccuracy() {
    const hits = state.posHits + state.audioHits;
    const misses = state.posMisses + state.audioMisses;
    const fa = state.posFalseAlarms + state.audioFalseAlarms;
    const denom = hits + misses + fa;
    if (denom <= 0) return null;
    return Math.round((hits / denom) * 1000) / 10;
  }

  function updateHud() {
    const timerEl = document.getElementById("nback-timer");
    const trialEl = document.getElementById("nback-trial-counter");
    const accEl = document.getElementById("nback-live-acc");
    const streakEl = document.getElementById("nback-live-streak");
    const statusEl = document.getElementById("nback-status-badge");
    const startBtn = document.getElementById("btn-nback-start");
    const posBtn = document.getElementById("btn-nback-pos");
    const audioBtn = document.getElementById("btn-nback-audio");

    const totalSec = (TOTAL_TRIALS * TRIAL_MS) / 1000;
    let remainingSec = totalSec;
    if (state.phase === "running" && state.sessionStartPerf > 0) {
      const elapsed = (performance.now() - state.sessionStartPerf) / 1000;
      remainingSec = Math.max(0, totalSec - elapsed);
    } else if (state.phase === "finished") {
      remainingSec = 0;
    }

    if (timerEl) {
      timerEl.textContent = `${remainingSec.toFixed(1)}s`;
    }
    if (trialEl) {
      const currentNum = Math.max(0, state.trialIndex + 1);
      trialEl.textContent = `${currentNum} / ${TOTAL_TRIALS}`;
    }
    if (accEl) {
      const liveAcc = computeLiveAccuracy();
      accEl.textContent = liveAcc === null ? "--" : `${liveAcc.toFixed(0)}%`;
    }
    if (streakEl) {
      streakEl.textContent = `${state.currentStreak}`;
    }

    if (statusEl) {
      if (state.phase === "countdown") {
        statusEl.textContent = `Starting in ${state.countdownValue}...`;
      } else if (state.phase === "running") {
        if (state.trialIndex < state.nLevel) {
          statusEl.textContent = `Priming (${state.trialIndex + 1}/${state.nLevel})`;
        } else {
          statusEl.textContent = `Live ${state.nLevel}-Back`;
        }
      } else if (state.phase === "finished") {
        statusEl.textContent = "Warmup Complete";
      } else {
        statusEl.textContent = `Ready • ${state.nLevel}-Back`;
      }
    }

    const isActive = state.phase === "running" || state.phase === "countdown";
    if (startBtn) {
      startBtn.textContent = isActive ? "Abort Run" : "Start 60s Warmup";
      startBtn.classList.toggle("btn-primary", !isActive);
    }

    const inputsEnabled = state.phase === "running" && state.trialIndex >= state.nLevel;
    const trial = state.sequence[state.trialIndex];
    if (posBtn) {
      posBtn.disabled = !inputsEnabled || Boolean(trial?.posResponded);
    }
    if (audioBtn) {
      audioBtn.disabled = !inputsEnabled || Boolean(trial?.audioResponded);
    }

    document.querySelectorAll("[data-nback-level]").forEach((btn) => {
      const lvl = Number(btn.getAttribute("data-nback-level"));
      btn.disabled = isActive;
      btn.classList.toggle("active", lvl === state.nLevel);
    });

    const modeBtn = document.getElementById("btn-nback-audio-mode");
    if (modeBtn) {
      modeBtn.textContent = AUDIO_MODE_LABELS[getAudioMode()];
    }
  }

  function finalizeTrialMisses(index) {
    if (index < state.nLevel || index >= state.sequence.length) return;
    const trial = state.sequence[index];
    if (!trial) return;

    if (trial.isPosTarget && !trial.posResponded) {
      state.posMisses += 1;
      trial.posOutcome = "miss";
      state.currentStreak = 0;
      pushFeedback("pos", "miss");
      flashButton("btn-nback-pos", "miss");
    }
    if (trial.isAudioTarget && !trial.audioResponded) {
      state.audioMisses += 1;
      trial.audioOutcome = "miss";
      state.currentStreak = 0;
      pushFeedback("audio", "miss");
      flashButton("btn-nback-audio", "miss");
    }
  }

  function handleMatchInput(channel) {
    if (state.phase !== "running") return;
    if (state.trialIndex < state.nLevel) return;
    const trial = state.sequence[state.trialIndex];
    if (!trial) return;

    const rt = Math.max(0, performance.now() - state.trialStartMs);

    if (channel === "pos") {
      if (trial.posResponded) return;
      trial.posResponded = true;
      if (trial.isPosTarget) {
        state.posHits += 1;
        trial.posOutcome = "hit";
        state.reactionTimes.push(rt);
        state.currentStreak += 1;
        state.maxStreak = Math.max(state.maxStreak, state.currentStreak);
        pushFeedback("pos", "hit");
        flashButton("btn-nback-pos", "hit");
        playFeedbackCue("hit");
      } else {
        state.posFalseAlarms += 1;
        trial.posOutcome = "false_alarm";
        state.currentStreak = 0;
        pushFeedback("pos", "false_alarm");
        flashButton("btn-nback-pos", "false_alarm");
        playFeedbackCue("false_alarm");
      }
    } else if (channel === "audio") {
      if (trial.audioResponded) return;
      trial.audioResponded = true;
      if (trial.isAudioTarget) {
        state.audioHits += 1;
        trial.audioOutcome = "hit";
        state.reactionTimes.push(rt);
        state.currentStreak += 1;
        state.maxStreak = Math.max(state.maxStreak, state.currentStreak);
        pushFeedback("audio", "hit");
        flashButton("btn-nback-audio", "hit");
        playFeedbackCue("hit");
      } else {
        state.audioFalseAlarms += 1;
        trial.audioOutcome = "false_alarm";
        state.currentStreak = 0;
        pushFeedback("audio", "false_alarm");
        flashButton("btn-nback-audio", "false_alarm");
        playFeedbackCue("false_alarm");
      }
    }

    updateHud();
  }

  function clearTimers() {
    if (stepTimer) {
      clearTimeout(stepTimer);
      stepTimer = null;
    }
  }

  function resetRunMetrics() {
    state.sequence = [];
    state.trialIndex = -1;
    state.trialStartMs = 0;
    state.sessionStartEpoch = 0;
    state.sessionStartPerf = 0;
    state.posHits = 0;
    state.posMisses = 0;
    state.posFalseAlarms = 0;
    state.audioHits = 0;
    state.audioMisses = 0;
    state.audioFalseAlarms = 0;
    state.reactionTimes = [];
    state.currentStreak = 0;
    state.maxStreak = 0;
    state.feedbacks = [];
    state.wavePulseStartMs = 0;
    state.activeLetterLabel = "";
  }

  function startSession() {
    ensureAudioContext();
    clearTimers();
    stopSpeech();
    resetRunMetrics();

    const resultCard = document.getElementById("nback-result-card");
    if (resultCard) resultCard.classList.add("hidden");

    state.sequence = buildSequence(state.nLevel);
    state.phase = "countdown";
    state.countdownValue = 3;
    state.countdownStartMs = performance.now();
    playFeedbackCue("countdown");
    updateHud();
    startRenderLoop();

    const tickCountdown = () => {
      if (state.phase !== "countdown") return;
      if (state.countdownValue > 1) {
        state.countdownValue -= 1;
        state.countdownStartMs = performance.now();
        playFeedbackCue("countdown");
        updateHud();
        stepTimer = setTimeout(tickCountdown, COUNTDOWN_STEP_MS);
      } else {
        state.phase = "running";
        state.sessionStartEpoch = Date.now() / 1000;
        state.sessionStartPerf = performance.now();
        advanceTrial(0);
      }
    };

    stepTimer = setTimeout(tickCountdown, COUNTDOWN_STEP_MS);
  }

  function advanceTrial(nextIndex) {
    if (state.phase !== "running") return;

    if (nextIndex > 0) {
      finalizeTrialMisses(nextIndex - 1);
    }

    if (nextIndex >= TOTAL_TRIALS) {
      completeSession();
      return;
    }

    state.trialIndex = nextIndex;
    state.trialStartMs = performance.now();
    state.wavePulseStartMs = state.trialStartMs;
    const trial = state.sequence[nextIndex];
    state.activeLetterLabel = trial.letter;

    speakLetter(trial.letter);
    updateHud();

    stepTimer = setTimeout(() => {
      advanceTrial(nextIndex + 1);
    }, TRIAL_MS);
  }

  function abortSession(silent = false) {
    clearTimers();
    stopSpeech();
    const wasRunning = state.phase === "running" || state.phase === "countdown";
    state.phase = "idle";
    resetRunMetrics();
    updateHud();
    if (wasRunning && !silent) {
      notify("Dual N-Back warmup aborted.");
    }
  }

  async function completeSession() {
    clearTimers();
    stopSpeech();
    state.phase = "finished";
    playFeedbackCue("complete");

    const completedEpoch = Date.now() / 1000;
    const durationSec = Math.max(
      10,
      Math.round(((performance.now() - state.sessionStartPerf) / 1000) * 10) / 10
    );
    const avgRt = state.reactionTimes.length
      ? Math.round(
          (state.reactionTimes.reduce((sum, v) => sum + v, 0) / state.reactionTimes.length) * 10
        ) / 10
      : 0;
    const scoredTrials = Math.max(1, TOTAL_TRIALS - state.nLevel);

    const payload = {
      n_level: state.nLevel,
      duration_sec: durationSec,
      started_at: state.sessionStartEpoch,
      completed_at: completedEpoch,
      trials_total: scoredTrials,
      pos_hits: state.posHits,
      pos_misses: state.posMisses,
      pos_false_alarms: state.posFalseAlarms,
      audio_hits: state.audioHits,
      audio_misses: state.audioMisses,
      audio_false_alarms: state.audioFalseAlarms,
      avg_reaction_ms: avgRt,
      meta: {
        audio_mode: getAudioMode(),
        max_streak: state.maxStreak,
      },
    };

    updateHud();

    try {
      const res = await fetch("/api/cognitive/nback/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not save warmup session");

      state.lastSessionId = data.session?.id || null;
      state.lastResult = data;
      state.stats = data.stats || state.stats;

      renderResultCard(data);
      renderStats(state.stats);
      if (data.records?.is_new_best_overall) {
        notify(`New overall Dual N-Back record: ${data.session.score} pts!`);
      } else if (data.records?.is_new_best_level) {
        notify(`New ${state.nLevel}-Back personal best: ${data.session.score} pts!`);
      } else {
        notify(`Warmup complete • ${data.session.combined_accuracy}% accuracy`);
      }
    } catch (err) {
      notify(err.message || "Failed to record warmup run.", true);
    }
  }

  function renderResultCard(data) {
    const card = document.getElementById("nback-result-card");
    const scoreEl = document.getElementById("nback-result-score");
    const badgesEl = document.getElementById("nback-result-badges");
    const breakdownEl = document.getElementById("nback-result-breakdown");
    if (!card || !data?.session) return;

    const s = data.session;
    const rec = data.records || {};
    const nextN = data.stats?.recommended_n_level || s.n_level;

    if (scoreEl) {
      scoreEl.textContent = `${s.score}`;
    }

    if (badgesEl) {
      const pills = [
        `<span class="tag-pill tag-accent font-mono">${s.n_level}-Back</span>`,
        `<span class="tag-pill tag-focus font-mono">${s.combined_accuracy}% Combined</span>`,
      ];
      if (rec.is_new_best_overall) {
        pills.push(`<span class="tag-pill tag-leisure font-mono">NEW ALL-TIME BEST</span>`);
      } else if (rec.is_new_best_level) {
        pills.push(`<span class="tag-pill tag-leisure font-mono">NEW ${s.n_level}-BACK BEST</span>`);
      }
      if (nextN > s.n_level) {
        pills.push(`<span class="tag-pill tag-focus font-mono">Ready for ${nextN}-Back</span>`);
      }
      badgesEl.innerHTML = pills.join("");
    }

    if (breakdownEl) {
      const rtText = s.avg_reaction_ms > 0 ? `${Math.round(s.avg_reaction_ms)}ms avg RT` : "No hits timed";
      breakdownEl.innerHTML = `
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
          <span>Position: <strong class="font-mono text-[var(--text)]">${s.pos_accuracy}%</strong> (${s.pos_hits}H / ${s.pos_misses}M / ${s.pos_false_alarms}FA)</span>
          <span>Audio: <strong class="font-mono text-[var(--text)]">${s.audio_accuracy}%</strong> (${s.audio_hits}H / ${s.audio_misses}M / ${s.audio_false_alarms}FA)</span>
          <span class="font-mono text-[var(--text-muted)]">${escHtml(rtText)}</span>
        </div>
      `;
    }

    card.classList.remove("hidden");
  }

  function renderAccuracyCurve(curve) {
    const canvas = document.getElementById("nback-curve-chart");
    const emptyEl = document.getElementById("nback-curve-empty");
    if (!canvas) return;

    const hasData = Array.isArray(curve) && curve.length > 0;
    if (emptyEl) emptyEl.classList.toggle("hidden", hasData);
    canvas.classList.toggle("hidden", !hasData);

    if (!hasData || typeof window.Chart !== "function") {
      if (curveChart) {
        curveChart.destroy();
        curveChart = null;
      }
      return;
    }

    const accent = cssVar("--accent", "#6366f1");
    const focus = cssVar("--focus", "#10b981");
    const leisure = cssVar("--leisure", "#f59e0b");
    const muted = cssVar("--text-muted", "#71717a");
    const border = cssVar("--border", "rgba(255,255,255,0.08)");

    const labels = curve.map((pt, i) => `#${i + 1} (${pt.n_level}B)`);
    const combinedData = curve.map((pt) => pt.combined_accuracy);
    const posData = curve.map((pt) => pt.pos_accuracy);
    const audioData = curve.map((pt) => pt.audio_accuracy);

    if (curveChart) {
      curveChart.destroy();
      curveChart = null;
    }

    curveChart = new window.Chart(canvas.getContext("2d"), {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "Combined %",
            data: combinedData,
            borderColor: accent,
            backgroundColor: accent,
            borderWidth: 2.2,
            pointRadius: 3,
            pointHoverRadius: 5,
            tension: 0.32,
            fill: false,
          },
          {
            label: "Position %",
            data: posData,
            borderColor: focus,
            backgroundColor: focus,
            borderWidth: 1.4,
            borderDash: [4, 3],
            pointRadius: 2,
            tension: 0.3,
            fill: false,
          },
          {
            label: "Audio %",
            data: audioData,
            borderColor: leisure,
            backgroundColor: leisure,
            borderWidth: 1.4,
            borderDash: [4, 3],
            pointRadius: 2,
            tension: 0.3,
            fill: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 300 },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: {
            display: true,
            labels: {
              color: muted,
              boxWidth: 10,
              boxHeight: 2,
              font: { size: 11, family: "JetBrains Mono, monospace" },
            },
          },
          tooltip: {
            callbacks: {
              title: (items) => {
                const idx = items[0]?.dataIndex ?? 0;
                const pt = curve[idx];
                return pt ? `${pt.date_label} • ${pt.n_level}-Back (Score ${pt.score})` : "";
              },
              label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y}%`,
            },
          },
        },
        scales: {
          x: {
            ticks: { color: muted, font: { size: 10, family: "JetBrains Mono, monospace" }, maxTicksLimit: 8 },
            grid: { display: false },
          },
          y: {
            min: 0,
            max: 100,
            ticks: {
              color: muted,
              stepSize: 25,
              font: { size: 10, family: "JetBrains Mono, monospace" },
              callback: (v) => `${v}%`,
            },
            grid: { color: border },
          },
        },
      },
    });
  }

  function renderStats(stats) {
    if (!stats) return;
    const pb = stats.personal_bests || {};

    const bestScoreEl = document.getElementById("nback-stat-best-score");
    const bestAccEl = document.getElementById("nback-stat-best-acc");
    const masteredEl = document.getElementById("nback-stat-mastered");
    const streakEl = document.getElementById("nback-stat-streak");
    const fastestRtEl = document.getElementById("nback-stat-fastest-rt");
    const sessionsEl = document.getElementById("nback-stat-sessions");
    const recEl = document.getElementById("nback-recommended-badge");
    const tbody = document.getElementById("nback-history-body");

    if (bestScoreEl) bestScoreEl.textContent = `${pb.best_score || 0}`;
    if (bestAccEl) bestAccEl.textContent = `${pb.best_accuracy || 0}%`;
    if (masteredEl) {
      masteredEl.textContent = pb.highest_mastered_n ? `${pb.highest_mastered_n}-Back` : "None";
    }
    if (streakEl) {
      const d = stats.streak_days || 0;
      streakEl.textContent = `${d} ${d === 1 ? "day" : "days"}`;
    }
    if (fastestRtEl) {
      fastestRtEl.textContent = pb.fastest_rt_ms > 0 ? `${Math.round(pb.fastest_rt_ms)}ms` : "--";
    }
    if (sessionsEl) {
      const trend =
        stats.trend_delta !== null && stats.trend_delta !== undefined
          ? ` (${stats.trend_delta >= 0 ? "+" : ""}${stats.trend_delta}%)`
          : "";
      sessionsEl.textContent = `${stats.total_sessions || 0}${trend}`;
    }
    if (recEl) {
      recEl.textContent = `Recommended: ${stats.recommended_n_level || 2}-Back`;
    }

    renderAccuracyCurve(stats.accuracy_curve || []);

    if (tbody) {
      const recent = Array.isArray(stats.recent_sessions) ? stats.recent_sessions : [];
      if (!recent.length) {
        tbody.innerHTML = `
          <tr>
            <td colspan="6" class="text-center text-xs text-[var(--text-muted)] py-6">
              Complete your first 60-second Dual N-Back warmup to track personal bests and accuracy curves.
            </td>
          </tr>
        `;
      } else {
        tbody.innerHTML = recent
          .slice(0, 8)
          .map((s) => {
            const accCls =
              s.combined_accuracy >= 80
                ? "text-[var(--focus)]"
                : s.combined_accuracy >= 60
                ? "text-[var(--text)]"
                : "text-[var(--leisure)]";
            const sprintTag = s.launched_sprint
              ? `<span class="tag-pill tag-focus" style="padding:1px 6px;font-size:10px;">Sprint</span>`
              : `<span class="text-[11px] text-[var(--text-muted)]">--</span>`;
            return `
              <tr>
                <td class="font-mono text-xs text-[var(--text-secondary)] whitespace-nowrap">${escHtml(s.date_label)}</td>
                <td class="whitespace-nowrap"><span class="tag-pill tag-accent font-mono" style="padding:1px 6px;font-size:10px;">${s.n_level}-Back</span></td>
                <td class="font-mono text-xs font-semibold ${accCls}">${s.combined_accuracy}%</td>
                <td class="font-mono text-xs text-[var(--text)]">${s.score}</td>
                <td class="whitespace-nowrap">${sprintTag}</td>
                <td class="text-right">
                  <button type="button" data-delete-nback="${s.id}" class="btn" style="padding:2px 8px;font-size:11px;">Delete</button>
                </td>
              </tr>
            `;
          })
          .join("");
      }
    }
  }

  async function refreshStats(applyRecommended = false) {
    try {
      const res = await fetch("/api/cognitive/nback/stats?limit=30");
      if (!res.ok) return;
      const data = await res.json();
      state.stats = data;
      if (applyRecommended && state.phase === "idle" && data.recommended_n_level) {
        state.nLevel = Math.max(1, Math.min(4, Number(data.recommended_n_level)));
      }
      renderStats(data);
      updateHud();
    } catch (err) {
      console.error(err);
    }
  }

  async function deleteSession(sessionId) {
    try {
      const res = await fetch(`/api/cognitive/nback/sessions/${sessionId}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Could not delete session");
      notify("Warmup session removed.");
      await refreshStats(false);
    } catch (err) {
      notify(err.message || "Delete failed.", true);
    }
  }

  async function handleLaunchSprintClick() {
    const minsInput = document.getElementById("nback-sprint-mins");
    const mins = Math.max(5, Math.min(180, Number(minsInput?.value || 25)));

    if (state.lastSessionId) {
      fetch(`/api/cognitive/nback/sessions/${state.lastSessionId}/sprint`, {
        method: "POST",
      }).catch(() => {});
    }

    closeModal();
    if (typeof callbacks.onLaunchSprint === "function") {
      callbacks.onLaunchSprint(mins);
    }
  }

  function roundedRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function resizeCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const size = Math.max(240, Math.floor(Math.min(rect.width || 340, rect.height || 340)));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const target = Math.floor(size * dpr);
    if (canvas.width !== target || canvas.height !== target) {
      canvas.width = target;
      canvas.height = target;
    }
    return { size, dpr };
  }

  function drawCanvas(now) {
    const canvas = document.getElementById("nback-canvas");
    if (!canvas || !state.open) return;

    const { size, dpr } = resizeCanvas(canvas);
    const ctx = canvas.getContext("2d");
    ctx.save();
    ctx.scale(dpr, dpr);

    const surface2 = cssVar("--surface-2", "#141418");
    const border = cssVar("--border", "rgba(255,255,255,0.09)");
    const accent = cssVar("--accent", "#6366f1");
    const focus = cssVar("--focus", "#10b981");
    const leisure = cssVar("--leisure", "#f59e0b");
    const danger = cssVar("--danger", "#ef4444");
    const textColor = cssVar("--text", "#f4f4f5");
    const muted = cssVar("--text-muted", "#71717a");

    ctx.clearRect(0, 0, size, size);

    const pad = 16;
    const gap = 12;
    const cellSize = (size - pad * 2 - gap * 2) / 3;
    const radius = 14;

    let activeCell = -1;
    let stimIntensity = 0;
    if (state.phase === "running" && state.trialIndex >= 0) {
      const elapsed = now - state.trialStartMs;
      if (elapsed >= 0 && elapsed <= STIMULUS_MS) {
        activeCell = state.sequence[state.trialIndex]?.pos ?? -1;
        const t = elapsed / STIMULUS_MS;
        stimIntensity = t < 0.16 ? t / 0.16 : Math.max(0, 1 - (t - 0.16) / 0.84);
      }
    } else if (state.phase === "idle") {
      const demoIdx = Math.floor(now / 1400) % OUTER_CELLS.length;
      const demoPhase = (now % 1400) / 1400;
      activeCell = OUTER_CELLS[demoIdx];
      stimIntensity = demoPhase < 0.45 ? Math.sin((demoPhase / 0.45) * Math.PI) * 0.35 : 0;
    }

    for (let idx = 0; idx < 9; idx += 1) {
      const row = Math.floor(idx / 3);
      const col = idx % 3;
      const x = pad + col * (cellSize + gap);
      const y = pad + row * (cellSize + gap);

      if (idx === 4) {
        roundedRectPath(ctx, x, y, cellSize, cellSize, radius);
        ctx.fillStyle = surface2;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = border;
        ctx.stroke();

        const cx = x + cellSize / 2;
        const cy = y + cellSize / 2;
        const ringR = cellSize * 0.34;

        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = border;
        ctx.lineWidth = 3;
        ctx.stroke();

        if (state.phase === "running" && state.sessionStartPerf > 0) {
          const totalMs = TOTAL_TRIALS * TRIAL_MS;
          const progress = Math.min(1, Math.max(0, (now - state.sessionStartPerf) / totalMs));
          ctx.beginPath();
          ctx.arc(cx, cy, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - progress));
          ctx.strokeStyle = accent;
          ctx.lineWidth = 3.2;
          ctx.lineCap = "round";
          ctx.stroke();

          const waveAge = now - state.wavePulseStartMs;
          if (waveAge >= 0 && waveAge < 650) {
            const wt = waveAge / 650;
            ctx.save();
            ctx.globalAlpha = (1 - wt) * 0.55;
            ctx.beginPath();
            ctx.arc(cx, cy, ringR * (0.4 + wt * 0.72), 0, Math.PI * 2);
            ctx.strokeStyle = accent;
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();
          }

          ctx.fillStyle = textColor;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          if (getAudioMode() === "visual_silent" && now - state.trialStartMs <= STIMULUS_MS) {
            ctx.font = `700 ${Math.round(cellSize * 0.34)}px "JetBrains Mono", monospace`;
            ctx.fillText(state.activeLetterLabel, cx, cy + 1);
          } else {
            ctx.strokeStyle = muted;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(cx - 7, cy);
            ctx.lineTo(cx + 7, cy);
            ctx.moveTo(cx, cy - 7);
            ctx.lineTo(cx, cy + 7);
            ctx.stroke();
          }
        } else if (state.phase === "countdown") {
          const ct = Math.min(1, (now - state.countdownStartMs) / COUNTDOWN_STEP_MS);
          const scale = 1.18 - ct * 0.22;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.scale(scale, scale);
          ctx.fillStyle = accent;
          ctx.font = `700 ${Math.round(cellSize * 0.42)}px "JetBrains Mono", monospace`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(state.countdownValue), 0, 2);
          ctx.restore();
        } else if (state.phase === "finished") {
          ctx.fillStyle = focus;
          ctx.font = `700 ${Math.round(cellSize * 0.2)}px "JetBrains Mono", monospace`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("DONE", cx, cy);
        } else {
          ctx.fillStyle = textColor;
          ctx.font = `700 ${Math.round(cellSize * 0.22)}px "JetBrains Mono", monospace`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(`${state.nLevel}B`, cx, cy - 5);
          ctx.fillStyle = muted;
          ctx.font = `500 ${Math.round(cellSize * 0.11)}px "Inter", sans-serif`;
          ctx.fillText("FOCUS", cx, cy + 12);
        }

        continue;
      }

      roundedRectPath(ctx, x, y, cellSize, cellSize, radius);
      ctx.fillStyle = surface2;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = border;
      ctx.stroke();

      if (idx === activeCell && stimIntensity > 0.01) {
        ctx.save();
        roundedRectPath(ctx, x + 2, y + 2, cellSize - 4, cellSize - 4, radius - 2);
        ctx.globalAlpha = Math.min(0.92, stimIntensity * 0.88);
        ctx.fillStyle = accent;
        ctx.shadowColor = accent;
        ctx.shadowBlur = 18 * stimIntensity;
        ctx.fill();

        const innerInset = 10 + (1 - stimIntensity) * 6;
        roundedRectPath(
          ctx,
          x + innerInset,
          y + innerInset,
          cellSize - innerInset * 2,
          cellSize - innerInset * 2,
          Math.max(4, radius - 6)
        );
        ctx.globalAlpha = stimIntensity * 0.38;
        ctx.fillStyle = "#ffffff";
        ctx.shadowBlur = 0;
        ctx.fill();
        ctx.restore();
      }
    }

    const recentFeedbacks = state.feedbacks.filter((f) => now - f.at < 460);
    state.feedbacks = recentFeedbacks;
    recentFeedbacks.forEach((fb) => {
      const alpha = Math.max(0, 1 - (now - fb.at) / 460);
      const fbColor =
        fb.kind === "hit" ? focus : fb.kind === "false_alarm" ? danger : leisure;
      ctx.save();
      ctx.globalAlpha = alpha * 0.85;
      roundedRectPath(ctx, 4, 4, size - 8, size - 8, 18);
      ctx.lineWidth = 3;
      ctx.strokeStyle = fbColor;
      ctx.stroke();
      ctx.restore();
    });

    ctx.restore();

    if (state.phase === "running") {
      updateHud();
    }
  }

  function startRenderLoop() {
    if (rafId) return;
    const loop = (now) => {
      if (!state.open) {
        rafId = null;
        return;
      }
      drawCanvas(now);
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
  }

  function stopRenderLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function openModal() {
    const modal = document.getElementById("nback-modal");
    if (!modal) return;
    state.open = true;
    modal.classList.remove("hidden");
    modal.classList.add("flex");
    document.body.style.overflow = "hidden";
    updateHud();
    startRenderLoop();
    refreshStats(true);
  }

  function closeModal() {
    const modal = document.getElementById("nback-modal");
    if (!modal) return;
    abortSession(true);
    stopRenderLoop();
    state.open = false;
    modal.classList.add("hidden");
    modal.classList.remove("flex");
    document.body.style.overflow = "";
  }

  function handleKeyDown(e) {
    if (!state.open) return;
    const tag = (e.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;

    if (e.key === "Escape") {
      e.preventDefault();
      closeModal();
      return;
    }

    if (e.code === "Space") {
      e.preventDefault();
      if (state.phase === "running" || state.phase === "countdown") {
        abortSession(false);
      } else {
        startSession();
      }
      return;
    }

    const lower = e.key.toLowerCase();
    if (lower === "a" || e.key === "ArrowLeft") {
      e.preventDefault();
      handleMatchInput("pos");
    } else if (lower === "l" || e.key === "ArrowRight") {
      e.preventDefault();
      handleMatchInput("audio");
    }
  }

  function bindEvents() {
    document.getElementById("btn-nback-close")?.addEventListener("click", closeModal);

    document.getElementById("nback-modal")?.addEventListener("click", (e) => {
      if (e.target?.id === "nback-modal") {
        closeModal();
      }
    });

    document.getElementById("btn-nback-start")?.addEventListener("click", () => {
      if (state.phase === "running" || state.phase === "countdown") {
        abortSession(false);
      } else {
        startSession();
      }
    });

    document.getElementById("btn-nback-pos")?.addEventListener("click", () => {
      handleMatchInput("pos");
    });

    document.getElementById("btn-nback-audio")?.addEventListener("click", () => {
      handleMatchInput("audio");
    });

    document.getElementById("btn-nback-audio-mode")?.addEventListener("click", () => {
      state.audioModeIdx = (state.audioModeIdx + 1) % AUDIO_MODES.length;
      updateHud();
      notify(`Audio mode: ${AUDIO_MODE_LABELS[getAudioMode()]}`);
    });

    document.querySelectorAll("[data-nback-level]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.phase === "running" || state.phase === "countdown") return;
        const lvl = Number(btn.getAttribute("data-nback-level"));
        if (lvl >= 1 && lvl <= 4) {
          state.nLevel = lvl;
          updateHud();
        }
      });
    });

    document.getElementById("btn-nback-launch-sprint")?.addEventListener("click", handleLaunchSprintClick);

    document.getElementById("btn-nback-play-again")?.addEventListener("click", startSession);

    document.getElementById("nback-history-body")?.addEventListener("click", (e) => {
      const btn = e.target?.closest("[data-delete-nback]");
      if (!btn) return;
      const id = Number(btn.getAttribute("data-delete-nback"));
      if (id > 0) deleteSession(id);
    });

    document.addEventListener("keydown", handleKeyDown);

    const canvas = document.getElementById("nback-canvas");
    if (canvas && typeof window.ResizeObserver === "function") {
      resizeObserver = new window.ResizeObserver(() => {
        if (state.open) drawCanvas(performance.now());
      });
      resizeObserver.observe(canvas);
    }
  }

  function init(opts = {}) {
    callbacks = { ...callbacks, ...opts };
    if (initialized) return;
    initialized = true;
    bindEvents();
    updateHud();
  }

  window.GhostFlowNBack = {
    init,
    open: openModal,
    close: closeModal,
    isOpen: () => state.open,
    refreshStats,
  };
})();