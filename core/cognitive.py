from __future__ import annotations

import json
import time
from datetime import date, datetime, timedelta
from typing import Any

from core.database import _db_lock, get_connection

DUAL_NBACK_GAME = "dual_nback"
LEVEL_MULTIPLIERS = {1: 0.78, 2: 1.0, 3: 1.28, 4: 1.55}

_initialized = False


def init_cognitive_db() -> None:
    global _initialized
    with _db_lock:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS cognitive_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                game_type TEXT NOT NULL,
                started_at REAL NOT NULL,
                completed_at REAL NOT NULL,
                duration_sec REAL NOT NULL,
                n_level INTEGER NOT NULL DEFAULT 2,
                trials_total INTEGER NOT NULL DEFAULT 0,
                pos_hits INTEGER NOT NULL DEFAULT 0,
                pos_misses INTEGER NOT NULL DEFAULT 0,
                pos_false_alarms INTEGER NOT NULL DEFAULT 0,
                audio_hits INTEGER NOT NULL DEFAULT 0,
                audio_misses INTEGER NOT NULL DEFAULT 0,
                audio_false_alarms INTEGER NOT NULL DEFAULT 0,
                pos_accuracy REAL NOT NULL DEFAULT 0.0,
                audio_accuracy REAL NOT NULL DEFAULT 0.0,
                combined_accuracy REAL NOT NULL DEFAULT 0.0,
                avg_reaction_ms REAL NOT NULL DEFAULT 0.0,
                score INTEGER NOT NULL DEFAULT 0,
                launched_sprint INTEGER NOT NULL DEFAULT 0,
                meta_json TEXT NOT NULL DEFAULT '{}'
            );
        """)
        cur.execute(
            "CREATE INDEX IF NOT EXISTS idx_cog_type_completed ON cognitive_sessions(game_type, completed_at DESC);"
        )
        cur.execute(
            "CREATE INDEX IF NOT EXISTS idx_cog_type_level_score ON cognitive_sessions(game_type, n_level, score DESC);"
        )
        conn.commit()
        conn.close()
        _initialized = True


def _ensure_db() -> None:
    if not _initialized:
        init_cognitive_db()


def _clamp_int(value: Any, low: int, high: int, default: int = 0) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return max(low, min(high, parsed))


def _clamp_float(value: Any, low: float, high: float, default: float = 0.0) -> float:
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return default
    return max(low, min(high, parsed))


def _compute_channel_accuracy(hits: int, misses: int, false_alarms: int) -> float:
    denom = hits + misses + false_alarms
    if denom <= 0:
        return 100.0
    return round((hits / denom) * 100.0, 1)


def _compute_nback_score(
    n_level: int,
    combined_acc: float,
    avg_reaction_ms: float,
    trials_total: int,
    duration_sec: float,
) -> int:
    mult = LEVEL_MULTIPLIERS.get(n_level, 1.0)
    completion_factor = min(1.0, max(0.25, trials_total / 20.0))
    speed_bonus = 0.0
    if combined_acc >= 50.0 and avg_reaction_ms > 0:
        speed_bonus = max(0.0, min(12.0, (1800.0 - avg_reaction_ms) / 100.0))
    duration_factor = min(1.0, max(0.35, duration_sec / 55.0))
    raw = (combined_acc * mult + speed_bonus) * completion_factor * duration_factor
    return max(0, int(round(raw)))


def _recommend_next_n(recent_rows: list[dict[str, Any]]) -> int:
    if not recent_rows:
        return 2
    latest = recent_rows[0]
    current_n = int(latest["n_level"])
    same_level = [r for r in recent_rows[:3] if int(r["n_level"]) == current_n]
    if not same_level:
        return current_n
    avg_acc = sum(float(r["combined_accuracy"]) for r in same_level) / len(same_level)
    if len(same_level) >= 2 and avg_acc >= 82.0 and current_n < 4:
        return current_n + 1
    if float(latest["combined_accuracy"]) >= 90.0 and current_n < 4:
        return current_n + 1
    if avg_acc < 52.0 and current_n > 1:
        return current_n - 1
    return current_n


def _compute_streak_days(timestamps: list[float]) -> int:
    if not timestamps:
        return 0
    unique_days = {datetime.fromtimestamp(ts).date() for ts in timestamps if ts > 0}
    if not unique_days:
        return 0
    today = date.today()
    cursor = today if today in unique_days else (today - timedelta(days=1))
    if cursor not in unique_days:
        return 0
    streak = 0
    while cursor in unique_days:
        streak += 1
        cursor -= timedelta(days=1)
    return streak


def _serialize_session(row: Any) -> dict[str, Any]:
    try:
        meta = json.loads(row["meta_json"] or "{}")
    except (TypeError, ValueError):
        meta = {}
    completed_ts = float(row["completed_at"])
    dt = datetime.fromtimestamp(completed_ts)
    return {
        "id": int(row["id"]),
        "game_type": row["game_type"],
        "started_at": float(row["started_at"]),
        "completed_at": completed_ts,
        "date_label": dt.strftime("%b %d %H:%M"),
        "day_key": dt.strftime("%Y-%m-%d"),
        "duration_sec": round(float(row["duration_sec"]), 1),
        "n_level": int(row["n_level"]),
        "trials_total": int(row["trials_total"]),
        "pos_hits": int(row["pos_hits"]),
        "pos_misses": int(row["pos_misses"]),
        "pos_false_alarms": int(row["pos_false_alarms"]),
        "audio_hits": int(row["audio_hits"]),
        "audio_misses": int(row["audio_misses"]),
        "audio_false_alarms": int(row["audio_false_alarms"]),
        "pos_accuracy": round(float(row["pos_accuracy"]), 1),
        "audio_accuracy": round(float(row["audio_accuracy"]), 1),
        "combined_accuracy": round(float(row["combined_accuracy"]), 1),
        "avg_reaction_ms": round(float(row["avg_reaction_ms"]), 1),
        "score": int(row["score"]),
        "launched_sprint": bool(row["launched_sprint"]),
        "meta": meta,
    }


def record_dual_nback_session(payload: dict[str, Any]) -> dict[str, Any]:
    _ensure_db()
    now_ts = time.time()
    n_level = _clamp_int(payload.get("n_level"), 1, 4, 2)
    duration_sec = _clamp_float(payload.get("duration_sec"), 5.0, 300.0, 60.0)
    completed_at = _clamp_float(payload.get("completed_at"), now_ts - 86400.0, now_ts + 60.0, now_ts)
    started_at = _clamp_float(payload.get("started_at"), completed_at - 600.0, completed_at, completed_at - duration_sec)
    trials_total = _clamp_int(payload.get("trials_total"), 1, 200, 20)

    pos_hits = _clamp_int(payload.get("pos_hits"), 0, 200, 0)
    pos_misses = _clamp_int(payload.get("pos_misses"), 0, 200, 0)
    pos_fa = _clamp_int(payload.get("pos_false_alarms"), 0, 200, 0)
    audio_hits = _clamp_int(payload.get("audio_hits"), 0, 200, 0)
    audio_misses = _clamp_int(payload.get("audio_misses"), 0, 200, 0)
    audio_fa = _clamp_int(payload.get("audio_false_alarms"), 0, 200, 0)
    avg_rt_ms = _clamp_float(payload.get("avg_reaction_ms"), 0.0, 10000.0, 0.0)

    pos_acc = _compute_channel_accuracy(pos_hits, pos_misses, pos_fa)
    audio_acc = _compute_channel_accuracy(audio_hits, audio_misses, audio_fa)
    total_hits = pos_hits + audio_hits
    total_misses = pos_misses + audio_misses
    total_fa = pos_fa + audio_fa
    combined_acc = _compute_channel_accuracy(total_hits, total_misses, total_fa)

    score = _compute_nback_score(n_level, combined_acc, avg_rt_ms, trials_total, duration_sec)

    raw_meta = payload.get("meta")
    meta_dict = raw_meta if isinstance(raw_meta, dict) else {}
    meta_json = json.dumps(meta_dict, ensure_ascii=True)

    with _db_lock:
        conn = get_connection()
        cur = conn.cursor()

        prev_overall = cur.execute(
            """
            SELECT MAX(score) AS max_score, COUNT(*) AS cnt
            FROM cognitive_sessions
            WHERE game_type = ?
            """,
            (DUAL_NBACK_GAME,),
        ).fetchone()
        prev_level = cur.execute(
            """
            SELECT MAX(score) AS max_score, MAX(combined_accuracy) AS max_acc, COUNT(*) AS cnt
            FROM cognitive_sessions
            WHERE game_type = ? AND n_level = ?
            """,
            (DUAL_NBACK_GAME, n_level),
        ).fetchone()

        prev_overall_max = int(prev_overall["max_score"] or 0)
        prev_overall_cnt = int(prev_overall["cnt"] or 0)
        prev_level_max = int(prev_level["max_score"] or 0)
        prev_level_acc = float(prev_level["max_acc"] or 0.0)
        prev_level_cnt = int(prev_level["cnt"] or 0)

        is_new_best_overall = score > prev_overall_max and (prev_overall_cnt > 0 or score > 0)
        is_new_best_level = score > prev_level_max and (prev_level_cnt > 0 or score > 0)
        is_new_best_acc = combined_acc > prev_level_acc and prev_level_cnt > 0

        cur.execute(
            """
            INSERT INTO cognitive_sessions (
                game_type, started_at, completed_at, duration_sec, n_level,
                trials_total, pos_hits, pos_misses, pos_false_alarms,
                audio_hits, audio_misses, audio_false_alarms,
                pos_accuracy, audio_accuracy, combined_accuracy,
                avg_reaction_ms, score, launched_sprint, meta_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
            """,
            (
                DUAL_NBACK_GAME,
                started_at,
                completed_at,
                round(duration_sec, 1),
                n_level,
                trials_total,
                pos_hits,
                pos_misses,
                pos_fa,
                audio_hits,
                audio_misses,
                audio_fa,
                pos_acc,
                audio_acc,
                combined_acc,
                round(avg_rt_ms, 1),
                score,
                meta_json,
            ),
        )
        session_id = int(cur.lastrowid)
        conn.commit()
        row = cur.execute(
            "SELECT * FROM cognitive_sessions WHERE id = ?",
            (session_id,),
        ).fetchone()
        conn.close()

    session = _serialize_session(row)
    stats = get_dual_nback_stats(limit=30)
    return {
        "session": session,
        "records": {
            "is_new_best_overall": is_new_best_overall,
            "is_new_best_level": is_new_best_level,
            "is_new_best_accuracy": is_new_best_acc,
        },
        "stats": stats,
    }


def mark_session_launched_sprint(session_id: int) -> bool:
    _ensure_db()
    with _db_lock:
        conn = get_connection()
        cur = conn.execute(
            "UPDATE cognitive_sessions SET launched_sprint = 1 WHERE id = ? AND game_type = ?",
            (int(session_id), DUAL_NBACK_GAME),
        )
        updated = cur.rowcount > 0
        conn.commit()
        conn.close()
    return updated


def delete_cognitive_session(session_id: int) -> bool:
    _ensure_db()
    with _db_lock:
        conn = get_connection()
        cur = conn.execute(
            "DELETE FROM cognitive_sessions WHERE id = ?",
            (int(session_id),),
        )
        deleted = cur.rowcount > 0
        conn.commit()
        conn.close()
    return deleted


def get_dual_nback_stats(limit: int = 30) -> dict[str, Any]:
    _ensure_db()
    safe_limit = _clamp_int(limit, 5, 100, 30)

    with _db_lock:
        conn = get_connection()
        rows = conn.execute(
            """
            SELECT *
            FROM cognitive_sessions
            WHERE game_type = ?
            ORDER BY completed_at DESC
            """,
            (DUAL_NBACK_GAME,),
        ).fetchall()
        conn.close()

    sessions = [_serialize_session(r) for r in rows]
    total_sessions = len(sessions)
    total_warmup_sec = round(sum(s["duration_sec"] for s in sessions), 1)
    sprint_launches = sum(1 for s in sessions if s["launched_sprint"])
    sprint_conversion_pct = (
        round((sprint_launches / total_sessions) * 100.0, 1) if total_sessions > 0 else 0.0
    )
    streak_days = _compute_streak_days([s["completed_at"] for s in sessions])
    recommended_n = _recommend_next_n(sessions)

    by_level: dict[str, dict[str, Any]] = {}
    for lvl in (1, 2, 3, 4):
        lvl_runs = [s for s in sessions if s["n_level"] == lvl]
        if not lvl_runs:
            by_level[str(lvl)] = {
                "n_level": lvl,
                "sessions": 0,
                "best_score": 0,
                "best_accuracy": 0.0,
                "avg_accuracy": 0.0,
                "fastest_rt_ms": 0.0,
            }
            continue
        valid_rts = [
            s["avg_reaction_ms"]
            for s in lvl_runs
            if s["avg_reaction_ms"] > 0 and s["combined_accuracy"] >= 60.0
        ]
        by_level[str(lvl)] = {
            "n_level": lvl,
            "sessions": len(lvl_runs),
            "best_score": max(s["score"] for s in lvl_runs),
            "best_accuracy": round(max(s["combined_accuracy"] for s in lvl_runs), 1),
            "avg_accuracy": round(
                sum(s["combined_accuracy"] for s in lvl_runs) / len(lvl_runs), 1
            ),
            "fastest_rt_ms": round(min(valid_rts), 1) if valid_rts else 0.0,
        }

    overall_best_score = max((s["score"] for s in sessions), default=0)
    overall_best_acc = round(max((s["combined_accuracy"] for s in sessions), default=0.0), 1)
    qualified_levels = [s["n_level"] for s in sessions if s["combined_accuracy"] >= 75.0]
    highest_mastered_n = max(qualified_levels, default=0)
    qualified_rts = [
        s["avg_reaction_ms"]
        for s in sessions
        if s["avg_reaction_ms"] > 0 and s["combined_accuracy"] >= 65.0
    ]
    fastest_rt = round(min(qualified_rts), 1) if qualified_rts else 0.0

    trend_delta = None
    if total_sessions >= 4:
        window = min(5, total_sessions // 2)
        recent_avg = sum(s["combined_accuracy"] for s in sessions[:window]) / window
        prev_avg = sum(s["combined_accuracy"] for s in sessions[window : window * 2]) / window
        trend_delta = round(recent_avg - prev_avg, 1)
    elif total_sessions >= 2:
        trend_delta = round(sessions[0]["combined_accuracy"] - sessions[1]["combined_accuracy"], 1)

    curve_slice = list(reversed(sessions[:safe_limit]))
    accuracy_curve = [
        {
            "id": s["id"],
            "completed_at": s["completed_at"],
            "date_label": s["date_label"],
            "n_level": s["n_level"],
            "pos_accuracy": s["pos_accuracy"],
            "audio_accuracy": s["audio_accuracy"],
            "combined_accuracy": s["combined_accuracy"],
            "avg_reaction_ms": s["avg_reaction_ms"],
            "score": s["score"],
        }
        for s in curve_slice
    ]

    return {
        "total_sessions": total_sessions,
        "total_warmup_sec": total_warmup_sec,
        "sprint_launches": sprint_launches,
        "sprint_conversion_pct": sprint_conversion_pct,
        "streak_days": streak_days,
        "recommended_n_level": recommended_n,
        "trend_delta": trend_delta,
        "personal_bests": {
            "best_score": overall_best_score,
            "best_accuracy": overall_best_acc,
            "highest_mastered_n": highest_mastered_n,
            "fastest_rt_ms": fastest_rt,
            "by_level": by_level,
        },
        "accuracy_curve": accuracy_curve,
        "recent_sessions": sessions[:15],
    }