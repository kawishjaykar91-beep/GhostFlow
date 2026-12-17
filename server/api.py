import csv
import io
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Query, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from core.config import load_settings, save_settings
from core.classifier import CONTENT_KEYWORDS, DEFAULT_PRODUCTIVE_CATEGORIES
from core.database import (
    get_connection,
    get_analytics_summary,
    get_range_bounds,
    get_custom_rules,
    save_category_rule,
    delete_category_rule,
    clear_all_data,
)
from core.engine import engine

import core.config as core_config
from core.snapshots import (
    create_snapshot,
    delete_snapshot,
    list_snapshots,
    restore_snapshot,
)

from typing import Any
from core.rule_packs import (
    apply_rule_pack_import,
    audit_category_rules,
    build_rule_pack,
    preview_rule_pack_import,
)

from core.cognitive import (
    delete_cognitive_session,
    get_dual_nback_stats,
    mark_session_launched_sprint,
    record_dual_nback_session,
)

UI_DIR = Path(__file__).resolve().parent.parent / "ui"

ALLOWED_RULE_TYPES = {"app", "domain", "content_id", "channel"}

AVAILABLE_CATEGORIES = list(
    dict.fromkeys(
        DEFAULT_PRODUCTIVE_CATEGORIES
        + list(CONTENT_KEYWORDS.keys())
        + ["Communication", "Other"]
    )
)

app = FastAPI(title="GhostFlow Local API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class PausePayload(BaseModel):
    paused: bool


class RulePayload(BaseModel):
    match_type: str
    pattern: str
    category: str

class SettingsPayload(BaseModel):
    idle_threshold_sec: int | None = None
    track_ghost_cursor: bool | None = None
    track_incognito: bool | None = None
    focus_guard_enabled: bool | None = None
    daily_recreational_budget_min: int | None = None
    distraction_streak_alert_min: int | None = None
    productive_categories: list[str] | None = None


class SnapshotCreatePayload(BaseModel):
    note: str = ""
    include_settings: bool = True


class SnapshotRestorePayload(BaseModel):
    filename: str
    restore_settings: bool = True

class RulePackPreviewPayload(BaseModel):
    pack: dict[str, Any]


class RulePackImportPayload(BaseModel):
    pack: dict[str, Any]
    strategy: str = "overwrite"
    import_productive_categories: bool = False


class DualNBackSessionPayload(BaseModel):
    n_level: int = 2
    duration_sec: float = 60.0
    started_at: float | None = None
    completed_at: float | None = None
    trials_total: int = 20
    pos_hits: int = 0
    pos_misses: int = 0
    pos_false_alarms: int = 0
    audio_hits: int = 0
    audio_misses: int = 0
    audio_false_alarms: int = 0
    avg_reaction_ms: float = 0.0
    meta: dict[str, Any] | None = None


def _fmt_short_min(seconds: float) -> str:
    mins = max(1, int(round(seconds / 60.0)))
    if mins < 60:
        return f"{mins}m"
    h = mins // 60
    m = mins % 60
    return f"{h}h {m}m" if m else f"{h}h"


def _fmt_hour_window(hour: int) -> str:
    h0 = datetime(2000, 1, 1, hour % 24).strftime("%I %p").lstrip("0")
    h1 = datetime(2000, 1, 1, (hour + 1) % 24).strftime("%I %p").lstrip("0")
    return f"{h0} – {h1}"


def _fmt_hour_short(hour: int) -> str:
    h = hour % 24
    if h == 0:
        return "12a"
    if h < 12:
        return f"{h}a"
    if h == 12:
        return "12p"
    return f"{h - 12}p"


def _fmt_clock(ts: float) -> str:
    if not ts:
        return ""
    return datetime.fromtimestamp(ts).strftime("%I:%M %p").lstrip("0")


def _fmt_iso(ts: float) -> str:
    if not ts:
        return ""
    return datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S")


def _resolve_range(range_type: str) -> tuple[float, float, bool]:
    now = datetime.now()
    if range_type == "yesterday":
        start_ts, end_ts = get_range_bounds(1)
        return start_ts, end_ts, False
    if range_type == "week":
        start_day = (now - timedelta(days=6)).replace(hour=0, minute=0, second=0, microsecond=0)
        return start_day.timestamp(), now.timestamp() + 1.0, True
    if range_type == "month":
        start_day = (now - timedelta(days=29)).replace(hour=0, minute=0, second=0, microsecond=0)
        return start_day.timestamp(), now.timestamp() + 1.0, True
    if range_type == "all":
        return 0.0, time.time() + 1.0, True
    start_ts, _ = get_range_bounds(0)
    return start_ts, time.time() + 1.0, True


def _recalculate_productivity(productive_cats: list[str]) -> int:
    prod_set = set(productive_cats)
    conn = get_connection()
    if productive_cats:
        placeholders = ",".join(["?"] * len(productive_cats))
        cur = conn.execute(
            f"""
            UPDATE activity_intervals
            SET is_productive = CASE WHEN category IN ({placeholders}) THEN 1 ELSE 0 END
            WHERE is_idle = 0
            """,
            tuple(productive_cats),
        )
    else:
        cur = conn.execute("UPDATE activity_intervals SET is_productive = 0 WHERE is_idle = 0")
    updated = cur.rowcount if cur.rowcount is not None else 0
    conn.commit()
    conn.close()

    with engine._lock:
        live = engine._current_slice
        if live and not live.get("is_idle"):
            live["is_productive"] = live.get("category", "Other") in prod_set

    return max(0, int(updated))


def _add_duration_by_hour(buckets: list[float], start_ts: float, end_ts: float, duration_sec: float) -> None:
    if duration_sec <= 0:
        return
    if end_ts <= start_ts:
        buckets[datetime.fromtimestamp(start_ts).hour] += duration_sec
        return

    cur = start_ts
    remaining = duration_sec
    for _ in range(48):
        if remaining <= 0.01 or cur >= end_ts:
            break
        dt = datetime.fromtimestamp(cur)
        next_hour_dt = dt.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
        next_ts = min(end_ts, next_hour_dt.timestamp())
        chunk = min(remaining, max(0.0, next_ts - cur))
        if chunk <= 0:
            buckets[dt.hour] += remaining
            break
        buckets[dt.hour] += chunk
        remaining -= chunk
        cur = next_ts


def _compute_hourly_distribution(
    start_ts: float,
    end_ts: float,
    include_live: bool = True,
) -> tuple[list[dict], dict]:
    conn = get_connection()
    rows = conn.execute(
        """
        SELECT start_ts, end_ts, duration_sec, is_productive
        FROM activity_intervals
        WHERE start_ts >= ? AND start_ts < ? AND is_idle = 0
        """,
        (start_ts, end_ts),
    ).fetchall()
    conn.close()

    hourly_prod = [0.0] * 24
    hourly_rec = [0.0] * 24
    hourly_active = [0.0] * 24

    for r in rows:
        s_ts = float(r["start_ts"])
        e_ts = float(r["end_ts"])
        dur = float(r["duration_sec"])
        _add_duration_by_hour(hourly_active, s_ts, e_ts, dur)
        if r["is_productive"]:
            _add_duration_by_hour(hourly_prod, s_ts, e_ts, dur)
        else:
            _add_duration_by_hour(hourly_rec, s_ts, e_ts, dur)

    if include_live:
        live = engine.get_current_slice_copy()
        if (
            live
            and not live.get("is_idle")
            and live.get("duration_sec", 0) >= 1.0
            and start_ts <= live["start_ts"] < end_ts
        ):
            s_ts = float(live["start_ts"])
            e_ts = float(live["end_ts"])
            dur = float(live["duration_sec"])
            _add_duration_by_hour(hourly_active, s_ts, e_ts, dur)
            if live.get("is_productive"):
                _add_duration_by_hour(hourly_prod, s_ts, e_ts, dur)
            else:
                _add_duration_by_hour(hourly_rec, s_ts, e_ts, dur)

    peak_hour = None
    peak_hour_sec = 0.0
    hourly: list[dict] = []

    for h in range(24):
        prod_s = hourly_prod[h]
        rec_s = hourly_rec[h]
        act_s = hourly_active[h]
        if prod_s > peak_hour_sec:
            peak_hour_sec = prod_s
            peak_hour = h
        hourly.append({
            "hour": h,
            "label": _fmt_hour_short(h),
            "window": _fmt_hour_window(h),
            "productive_min": round(prod_s / 60.0, 1),
            "recreational_min": round(rec_s / 60.0, 1),
            "active_min": round(act_s / 60.0, 1),
            "focus_pct": int(round((prod_s / act_s) * 100.0)) if act_s > 0 else 0,
        })

    peak_info = {
        "peak_hour": peak_hour,
        "peak_hour_label": (
            _fmt_hour_window(peak_hour)
            if peak_hour is not None and peak_hour_sec >= 60.0
            else "Not enough data"
        ),
        "peak_hour_productive_sec": round(peak_hour_sec, 1),
        "peak_hour_focus_pct": (
            int(round((peak_hour_sec / hourly_active[peak_hour]) * 100.0))
            if peak_hour is not None and hourly_active[peak_hour] > 0
            else 0
        ),
    }

    return hourly, peak_info


def _compute_focus_insights(start_ts: float, end_ts: float, include_live: bool = True) -> dict:
    conn = get_connection()
    rows = conn.execute(
        """
        SELECT start_ts, end_ts, duration_sec, app_name, domain,
               category, is_productive, is_idle
        FROM activity_intervals
        WHERE start_ts >= ? AND start_ts < ?
        ORDER BY start_ts ASC
        """,
        (start_ts, end_ts),
    ).fetchall()
    conn.close()

    slices: list[dict] = []
    for r in rows:
        slices.append({
            "start_ts": float(r["start_ts"]),
            "end_ts": float(r["end_ts"]),
            "duration_sec": float(r["duration_sec"]),
            "app_name": r["app_name"] or "",
            "domain": (r["domain"] or "").lower(),
            "category": r["category"] or "Other",
            "is_productive": bool(r["is_productive"]),
            "is_idle": bool(r["is_idle"]),
        })

    if include_live:
        live = engine.get_current_slice_copy()
        if live and live.get("duration_sec", 0) >= 1.0 and start_ts <= live["start_ts"] < end_ts:
            slices.append({
                "start_ts": float(live["start_ts"]),
                "end_ts": float(live["end_ts"]),
                "duration_sec": float(live["duration_sec"]),
                "app_name": live.get("app_name", ""),
                "domain": (live.get("domain") or "").lower(),
                "category": live.get("category", "Other"),
                "is_productive": bool(live.get("is_productive")),
                "is_idle": bool(live.get("is_idle")),
            })

    hourly_prod = [0.0] * 24
    hourly_active = [0.0] * 24

    longest_sec = 0.0
    longest_start = 0.0
    longest_end = 0.0
    longest_cat = ""
    deep_work_sessions = 0
    total_productive_sec = 0.0
    total_active_sec = 0.0

    cur_sec = 0.0
    cur_start = 0.0
    cur_end = 0.0
    cur_cats: dict[str, float] = {}

    def flush_streak() -> None:
        nonlocal longest_sec, longest_start, longest_end, longest_cat, deep_work_sessions
        nonlocal cur_sec, cur_start, cur_end, cur_cats
        if cur_sec > 0:
            if cur_sec >= 900.0:
                deep_work_sessions += 1
            if cur_sec > longest_sec:
                longest_sec = cur_sec
                longest_start = cur_start
                longest_end = cur_end
                longest_cat = max(cur_cats, key=lambda c: cur_cats[c]) if cur_cats else ""
        cur_sec = 0.0
        cur_start = 0.0
        cur_end = 0.0
        cur_cats = {}

    for s in slices:
        if not s["is_idle"]:
            total_active_sec += s["duration_sec"]
            _add_duration_by_hour(hourly_active, s["start_ts"], s["end_ts"], s["duration_sec"])
            if s["is_productive"]:
                total_productive_sec += s["duration_sec"]
                _add_duration_by_hour(hourly_prod, s["start_ts"], s["end_ts"], s["duration_sec"])

        is_dashboard = s["domain"] in ("127.0.0.1", "localhost")
        if s["is_idle"] or not s["is_productive"]:
            if cur_sec > 0 and is_dashboard and s["duration_sec"] < 60.0:
                cur_end = max(cur_end, s["end_ts"])
                continue
            flush_streak()
            continue

        if cur_sec > 0 and (s["start_ts"] - cur_end) > 90.0:
            flush_streak()

        if cur_sec == 0.0:
            cur_start = s["start_ts"]
        cur_sec += s["duration_sec"]
        cur_end = max(cur_end, s["end_ts"])
        cat = s["category"] or "Other"
        cur_cats[cat] = cur_cats.get(cat, 0.0) + s["duration_sec"]

    current_focus_streak_sec = 0.0
    if include_live and cur_sec > 0 and (time.time() - cur_end) <= 90.0:
        current_focus_streak_sec = round(cur_sec, 1)

    flush_streak()

    peak_hour = None
    peak_hour_sec = 0.0
    for h, sec in enumerate(hourly_prod):
        if sec > peak_hour_sec:
            peak_hour_sec = sec
            peak_hour = h

    peak_hour_label = _fmt_hour_window(peak_hour) if peak_hour is not None and peak_hour_sec >= 60.0 else "Not enough data"
    peak_hour_pct = (
        round((peak_hour_sec / hourly_active[peak_hour]) * 100.0)
        if peak_hour is not None and hourly_active[peak_hour] > 0
        else 0
    )

    streak_window = ""
    if longest_sec >= 60.0 and longest_start and longest_end:
        streak_window = f"{_fmt_clock(longest_start)} – {_fmt_clock(longest_end)}"

    prod_ratio = (total_productive_sec / total_active_sec) if total_active_sec > 0 else 0.0
    streak_bonus = min(1.0, longest_sec / 2700.0)
    focus_score = round((prod_ratio * 75.0) + (streak_bonus * 25.0)) if total_active_sec >= 60.0 else 0

    return {
        "peak_hour": peak_hour,
        "peak_hour_label": peak_hour_label,
        "peak_hour_productive_sec": round(peak_hour_sec, 1),
        "peak_hour_focus_pct": int(peak_hour_pct),
        "longest_streak_sec": round(longest_sec, 1),
        "longest_streak_window": streak_window,
        "longest_streak_category": longest_cat,
        "current_focus_streak_sec": current_focus_streak_sec,
        "deep_work_sessions": deep_work_sessions,
        "focus_score": int(focus_score),
    }


def _compute_focus_guard(settings: dict) -> dict:
    enabled = bool(settings.get("focus_guard_enabled", True))
    budget_min = max(5, min(720, int(settings.get("daily_recreational_budget_min", 45) or 45)))
    streak_min = max(3, min(180, int(settings.get("distraction_streak_alert_min", 15) or 15)))
    budget_sec = float(budget_min * 60)
    streak_threshold_sec = float(streak_min * 60)

    today_start, _ = get_range_bounds(0)
    now = time.time()

    conn = get_connection()
    rows = conn.execute(
        """
        SELECT start_ts, end_ts, duration_sec, app_name, domain, content_title,
               category, is_productive, is_idle
        FROM activity_intervals
        WHERE start_ts >= ? AND start_ts < ?
        ORDER BY start_ts DESC
        """,
        (today_start, now + 1.0),
    ).fetchall()
    conn.close()

    slices: list[dict] = []
    live = engine.get_current_slice_copy()
    if live and live.get("duration_sec", 0) >= 1.0 and today_start <= live["start_ts"] < (now + 1.0):
        slices.append({
            "start_ts": float(live["start_ts"]),
            "end_ts": float(live["end_ts"]),
            "duration_sec": float(live["duration_sec"]),
            "app_name": live.get("app_name", ""),
            "domain": (live.get("domain") or "").lower(),
            "content_title": live.get("content_title", ""),
            "category": live.get("category", "Other"),
            "is_productive": bool(live.get("is_productive")),
            "is_idle": bool(live.get("is_idle")),
        })

    for r in rows:
        slices.append({
            "start_ts": float(r["start_ts"]),
            "end_ts": float(r["end_ts"]),
            "duration_sec": float(r["duration_sec"]),
            "app_name": r["app_name"] or "",
            "domain": (r["domain"] or "").lower(),
            "content_title": r["content_title"] or "",
            "category": r["category"] or "Other",
            "is_productive": bool(r["is_productive"]),
            "is_idle": bool(r["is_idle"]),
        })

    used_sec = 0.0
    cat_distraction: dict[str, float] = {}
    for s in slices:
        if not s["is_idle"] and not s["is_productive"]:
            used_sec += s["duration_sec"]
            cat = s["category"] or "Other"
            cat_distraction[cat] = cat_distraction.get(cat, 0.0) + s["duration_sec"]

    streak_sec = 0.0
    started_streak = False
    last_start_ts = now

    for s in slices:
        is_dashboard = s["domain"] in ("127.0.0.1", "localhost")
        if not started_streak:
            if is_dashboard and s["duration_sec"] < 120.0:
                last_start_ts = s["start_ts"]
                continue
            if s["is_idle"] or s["is_productive"]:
                break
            started_streak = True
            streak_sec += s["duration_sec"]
            last_start_ts = s["start_ts"]
        else:
            if (last_start_ts - s["end_ts"]) > 90.0:
                break
            if is_dashboard and s["duration_sec"] < 60.0:
                last_start_ts = s["start_ts"]
                continue
            if s["is_idle"] or s["is_productive"]:
                break
            streak_sec += s["duration_sec"]
            last_start_ts = s["start_ts"]

    used_sec = round(used_sec, 1)
    streak_sec = round(streak_sec, 1)
    remaining_sec = round(max(0.0, budget_sec - used_sec), 1)
    over_budget_sec = round(max(0.0, used_sec - budget_sec), 1)
    used_pct = round((used_sec / budget_sec) * 100.0, 1) if budget_sec > 0 else 0.0

    budget_exceeded = used_sec >= budget_sec
    budget_warning = (not budget_exceeded) and (used_pct >= 80.0)
    streak_alert = streak_sec >= streak_threshold_sec

    top_distraction_category = ""
    top_distraction_sec = 0.0
    if cat_distraction:
        top_distraction_category = max(cat_distraction, key=lambda c: cat_distraction[c])
        top_distraction_sec = round(cat_distraction[top_distraction_category], 1)

    if not enabled:
        status = "disabled"
        message = "Focus Guard is turned off in Settings."
    elif budget_exceeded:
        status = "exceeded"
        over_text = f" by {_fmt_short_min(over_budget_sec)}" if over_budget_sec >= 60 else ""
        message = f"Daily leisure budget exceeded{over_text} ({_fmt_short_min(used_sec)} / {budget_min}m). Time to lock back in."
    elif streak_alert:
        status = "streak_alert"
        message = f"Off-task for {_fmt_short_min(streak_sec)} straight (alert limit: {streak_min}m). Take a breath and refocus."
    elif budget_warning:
        status = "warning"
        message = f"{int(round(used_pct))}% of today's leisure budget used — {_fmt_short_min(remaining_sec)} left."
    else:
        status = "ok"
        message = f"On track — {_fmt_short_min(remaining_sec)} of leisure budget remaining today."

    return {
        "enabled": enabled,
        "status": status,
        "budget_min": budget_min,
        "budget_sec": budget_sec,
        "used_sec": used_sec,
        "remaining_sec": remaining_sec,
        "over_budget_sec": over_budget_sec,
        "used_pct": used_pct,
        "streak_sec": streak_sec,
        "streak_threshold_min": streak_min,
        "streak_threshold_sec": streak_threshold_sec,
        "budget_exceeded": enabled and budget_exceeded,
        "budget_warning": enabled and budget_warning,
        "streak_alert": enabled and streak_alert,
        "top_distraction_category": top_distraction_category,
        "top_distraction_sec": top_distraction_sec,
        "message": message,
    }


def _apply_rule_to_live_slice(
    match_type: str,
    pattern: str,
    category: str,
    productive_cats: list[str],
) -> None:
    pattern_clean = (pattern or "").strip().lower()
    if match_type == "domain":
        pattern_clean = pattern_clean.removeprefix("www.")
        if pattern_clean in ("m.youtube.com", "youtu.be"):
            pattern_clean = "youtube.com"
    if not pattern_clean:
        return

    is_prod = category in productive_cats
    with engine._lock:
        live = engine._current_slice
        if not live or live.get("is_idle"):
            return

        matched = False
        if match_type == "app" and (live.get("app_name") or "").strip().lower() == pattern_clean:
            matched = True
        elif match_type == "domain" and (live.get("domain") or "").strip().lower() == pattern_clean:
            matched = True
        elif match_type == "content_id" and (live.get("content_id") or "").strip().lower() == pattern_clean:
            matched = True
        elif match_type == "channel" and (live.get("content_channel") or "").strip().lower() == pattern_clean:
            matched = True

        if matched:
            live["category"] = category
            live["is_productive"] = is_prod


def _build_youtube_analytics(
    videos: list[dict],
    rules: dict | None = None,
    productive_cats: list[str] | None = None,
) -> dict:
    rules = rules or {}
    video_rules = rules.get("content_id", {})
    channel_rules = rules.get("channel", {})
    prod_set = set(productive_cats or DEFAULT_PRODUCTIVE_CATEGORIES)

    total_sec = 0.0
    productive_sec = 0.0
    recreational_sec = 0.0
    shorts_sec = 0.0
    longform_sec = 0.0
    shorts_count = 0
    longform_count = 0

    cat_map: dict[str, dict] = {}
    channel_map: dict[str, dict] = {}

    for v in videos:
        sec = float(v.get("watch_sec") or 0.0)
        is_prod = bool(v.get("is_productive"))
        is_short = v.get("content_type") == "youtube_short"
        cat = v.get("category") or "Entertainment"
        raw_ch = (v.get("channel") or "").strip()
        ch = raw_ch or "Unknown Channel"
        ch_key = raw_ch.lower()
        cid_key = (v.get("content_id") or "").strip().lower()

        if cid_key and cid_key in video_rules:
            v["has_rule"] = True
            v["rule_source"] = "video"
        elif ch_key and ch_key in channel_rules:
            v["has_rule"] = True
            v["rule_source"] = "channel"
        else:
            v["has_rule"] = False
            v["rule_source"] = ""

        total_sec += sec
        if is_prod:
            productive_sec += sec
        else:
            recreational_sec += sec

        if is_short:
            shorts_sec += sec
            shorts_count += 1
        else:
            longform_sec += sec
            longform_count += 1

        if cat not in cat_map:
            cat_map[cat] = {
                "category": cat,
                "total_sec": 0.0,
                "is_productive": 1 if is_prod else 0,
            }
        cat_map[cat]["total_sec"] = round(cat_map[cat]["total_sec"] + sec, 1)

        group_key = ch_key if raw_ch else "__unknown__"
        if group_key not in channel_map:
            channel_map[group_key] = {
                "channel": ch,
                "watch_sec": 0.0,
                "video_count": 0,
                "cat_secs": {},
                "can_override": bool(raw_ch),
                "has_rule": bool(ch_key and ch_key in channel_rules),
                "rule_category": channel_rules.get(ch_key, "") if ch_key else "",
            }
        entry = channel_map[group_key]
        entry["watch_sec"] = round(entry["watch_sec"] + sec, 1)
        entry["video_count"] += 1
        entry["cat_secs"][cat] = entry["cat_secs"].get(cat, 0.0) + sec

    categories = sorted(cat_map.values(), key=lambda x: x["total_sec"], reverse=True)

    channels = []
    for entry in sorted(channel_map.values(), key=lambda x: x["watch_sec"], reverse=True)[:15]:
        if entry["rule_category"]:
            dom_cat = entry["rule_category"]
        elif entry["cat_secs"]:
            dom_cat = max(entry["cat_secs"], key=lambda c: entry["cat_secs"][c])
        else:
            dom_cat = "Entertainment"
        channels.append({
            "channel": entry["channel"],
            "watch_sec": entry["watch_sec"],
            "video_count": entry["video_count"],
            "category": dom_cat,
            "is_productive": 1 if dom_cat in prod_set else 0,
            "can_override": entry["can_override"],
            "has_rule": entry["has_rule"],
        })

    return {
        "total_sec": round(total_sec, 1),
        "productive_sec": round(productive_sec, 1),
        "recreational_sec": round(recreational_sec, 1),
        "longform_sec": round(longform_sec, 1),
        "shorts_sec": round(shorts_sec, 1),
        "video_count": len(videos),
        "longform_count": longform_count,
        "shorts_count": shorts_count,
        "categories": categories,
        "channels": channels,
    }


def _merge_live_slice(summary: dict, start_ts: float, end_ts: float) -> dict:
    live = engine.get_current_slice_copy()
    if not live or live.get("duration_sec", 0) < 1.0:
        return summary
    if not (start_ts <= live["start_ts"] < end_ts):
        return summary

    dur = round(live["duration_sec"], 1)
    totals = summary["totals"]
    totals["total_clicks"] += live.get("mouse_clicks", 0)
    totals["total_keypresses"] += live.get("keypresses", 0)

    if live.get("is_idle"):
        totals["idle_sec"] += dur
    else:
        totals["active_sec"] += dur
        if live.get("is_productive"):
            totals["productive_sec"] += dur
        else:
            totals["recreational_sec"] += dur

        cat = live.get("category", "Other")
        found_cat = False
        for c in summary["categories"]:
            if c["category"] == cat:
                c["total_sec"] = round(c["total_sec"] + dur, 1)
                found_cat = True
                break
        if not found_cat:
            summary["categories"].append({
                "category": cat,
                "total_sec": dur,
                "is_productive": 1 if live.get("is_productive") else 0,
            })
        summary["categories"].sort(key=lambda x: x["total_sec"], reverse=True)

        app_name = live.get("app_name", "Unknown")
        found_app = False
        for a in summary["apps"]:
            if a["app_name"] == app_name:
                a["total_sec"] = round(a["total_sec"] + dur, 1)
                found_app = True
                break
        if not found_app:
            summary["apps"].append({
                "app_name": app_name,
                "category": cat,
                "total_sec": dur,
            })
        summary["apps"].sort(key=lambda x: x["total_sec"], reverse=True)

        domain = live.get("domain", "")
        if domain:
            found_dom = False
            for w in summary["websites"]:
                if w["domain"] == domain:
                    w["total_sec"] = round(w["total_sec"] + dur, 1)
                    found_dom = True
                    break
            if not found_dom:
                summary["websites"].append({
                    "domain": domain,
                    "category": cat,
                    "total_sec": dur,
                })
            summary["websites"].sort(key=lambda x: x["total_sec"], reverse=True)

        ctype = live.get("content_type", "")
        if ctype in ("youtube_video", "youtube_short") and live.get("content_id"):
            cid = live["content_id"]
            found_vid = False
            for v in summary["videos"]:
                if v["content_id"] == cid:
                    v["watch_sec"] = round(v["watch_sec"] + dur, 1)
                    v["last_watched"] = live["end_ts"]
                    v["category"] = cat
                    v["is_productive"] = 1 if live.get("is_productive") else 0
                    if live.get("content_title") and live["content_title"].lower() != "youtube":
                        v["title"] = live["content_title"]
                    if live.get("content_channel"):
                        v["channel"] = live["content_channel"]
                    found_vid = True
                    break
            if not found_vid:
                summary["videos"].append({
                    "content_id": cid,
                    "title": live.get("content_title") or "Untitled Video",
                    "channel": live.get("content_channel", ""),
                    "content_type": ctype,
                    "category": cat,
                    "is_productive": 1 if live.get("is_productive") else 0,
                    "watch_sec": dur,
                    "last_watched": live["end_ts"],
                })
            summary["videos"].sort(key=lambda x: x["watch_sec"], reverse=True)

    summary["timeline"].insert(0, {
        "id": -1,
        **live,
        "is_productive": 1 if live.get("is_productive") else 0,
        "is_idle": 1 if live.get("is_idle") else 0,
    })
    return summary


@app.get("/api/status")
def api_status():
    status = engine.get_live_status()
    status["focus_guard"] = _compute_focus_guard(load_settings())
    return status


@app.get("/api/summary")
def api_summary(range_type: str = Query("today", alias="range")):
    start_ts, end_ts, include_live = _resolve_range(range_type)

    summary = get_analytics_summary(start_ts, end_ts)
    if include_live:
        summary = _merge_live_slice(summary, start_ts, end_ts)

    settings = load_settings()
    rules = get_custom_rules()
    summary["youtube"] = _build_youtube_analytics(
        summary.get("videos", []),
        rules=rules,
        productive_cats=settings.get("productive_categories", DEFAULT_PRODUCTIVE_CATEGORIES),
    )
    summary["focus_guard"] = _compute_focus_guard(settings)
    summary["insights"] = _compute_focus_insights(start_ts, end_ts, include_live=include_live)
    summary["available_categories"] = AVAILABLE_CATEGORIES
    return summary


@app.get("/api/trends")
def api_trends(days: int = 7):
    days = max(2, min(days, 30))
    now = datetime.now()
    now_ts = time.time() + 1.0
    window_start_dt = (now - timedelta(days=days - 1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )

    result = []
    total_active_sec = 0.0
    total_productive_sec = 0.0
    total_recreational_sec = 0.0
    total_deep_sessions = 0
    active_days = 0
    score_sum = 0
    best_day_date = "None yet"
    best_day_prod_sec = 0.0

    for offset in range(days - 1, -1, -1):
        day_dt = (now - timedelta(days=offset)).replace(hour=0, minute=0, second=0, microsecond=0)
        start_ts = day_dt.timestamp()
        end_ts = now_ts if offset == 0 else (day_dt + timedelta(days=1)).timestamp()
        data = get_analytics_summary(start_ts, end_ts)
        if offset == 0:
            data = _merge_live_slice(data, start_ts, end_ts)

        act_sec = float(data["totals"]["active_sec"] or 0.0)
        prod_sec = float(data["totals"]["productive_sec"] or 0.0)
        rec_sec = float(data["totals"]["recreational_sec"] or 0.0)
        day_ins = _compute_focus_insights(start_ts, end_ts, include_live=(offset == 0))

        total_active_sec += act_sec
        total_productive_sec += prod_sec
        total_recreational_sec += rec_sec
        total_deep_sessions += int(day_ins.get("deep_work_sessions", 0))

        if act_sec >= 60.0:
            active_days += 1
            score_sum += int(day_ins.get("focus_score", 0))

        date_label = day_dt.strftime("%a %d")
        if prod_sec > best_day_prod_sec:
            best_day_prod_sec = prod_sec
            best_day_date = date_label

        result.append({
            "date": date_label,
            "active_min": round(act_sec / 60.0, 1),
            "productive_min": round(prod_sec / 60.0, 1),
            "recreational_min": round(rec_sec / 60.0, 1),
            "focus_pct": int(round((prod_sec / act_sec) * 100.0)) if act_sec > 0 else 0,
            "focus_score": int(day_ins.get("focus_score", 0)),
        })

    hourly, peak_info = _compute_hourly_distribution(
        window_start_dt.timestamp(),
        now_ts,
        include_live=True,
    )

    avg_focus_score = int(round(score_sum / active_days)) if active_days > 0 else 0
    avg_daily_prod_sec = round(total_productive_sec / active_days, 1) if active_days > 0 else 0.0

    return {
        "days": result,
        "hourly": hourly,
        "summary": {
            "window_days": days,
            "active_days": active_days,
            "total_active_sec": round(total_active_sec, 1),
            "total_productive_sec": round(total_productive_sec, 1),
            "total_recreational_sec": round(total_recreational_sec, 1),
            "avg_daily_productive_sec": avg_daily_prod_sec,
            "avg_focus_score": avg_focus_score,
            "best_day_date": best_day_date if best_day_prod_sec >= 60.0 else "None yet",
            "best_day_productive_sec": round(best_day_prod_sec, 1),
            "deep_work_sessions": total_deep_sessions,
            "peak_hour_label": peak_info["peak_hour_label"],
            "peak_hour_productive_sec": peak_info["peak_hour_productive_sec"],
            "peak_hour_focus_pct": peak_info["peak_hour_focus_pct"],
        },
    }


@app.post("/api/pause")
def api_pause(payload: PausePayload):
    engine.set_paused(payload.paused)
    return {"paused": payload.paused}


@app.get("/api/rules")
def api_get_rules():
    rules = get_custom_rules()
    video_meta: dict[str, dict] = {}
    cid_rules = rules.get("content_id", {})
    if cid_rules:
        conn = get_connection()
        rows = conn.execute(
            """
            SELECT content_id, content_title, content_channel
            FROM activity_intervals
            WHERE content_id != '' AND content_title != ''
            ORDER BY start_ts DESC
            """
        ).fetchall()
        conn.close()
        for r in rows:
            key = (r["content_id"] or "").strip().lower()
            if key and key not in video_meta:
                video_meta[key] = {
                    "title": r["content_title"] or "",
                    "channel": r["content_channel"] or "",
                }

    type_order = {"app": 0, "domain": 1, "channel": 2, "content_id": 3}
    items = []
    for mtype, mapping in rules.items():
        if not isinstance(mapping, dict):
            continue
        for pat, cat in mapping.items():
            meta = video_meta.get(pat.lower(), {}) if mtype == "content_id" else {}
            items.append({
                "match_type": mtype,
                "pattern": pat,
                "category": cat,
                "display_title": meta.get("title", ""),
                "display_subtitle": meta.get("channel", ""),
            })

    items.sort(key=lambda x: (type_order.get(x["match_type"], 9), x["pattern"].lower()))
    return {
        "rules": rules,
        "items": items,
        "categories": AVAILABLE_CATEGORIES,
    }


@app.post("/api/rules")
def api_save_rule(payload: RulePayload):
    match_type = (payload.match_type or "").strip().lower()
    pattern = (payload.pattern or "").strip()
    category = (payload.category or "").strip()

    if match_type not in ALLOWED_RULE_TYPES:
        raise HTTPException(status_code=400, detail="Unsupported rule match_type")
    if not pattern or not category:
        raise HTTPException(status_code=400, detail="Pattern and category are required")
    if match_type == "channel" and pattern.lower() == "unknown channel":
        raise HTTPException(status_code=400, detail="Cannot create a rule for Unknown Channel")

    settings = load_settings()
    productive_cats = settings.get("productive_categories", DEFAULT_PRODUCTIVE_CATEGORIES)
    updated_rows = save_category_rule(match_type, pattern, category, productive_cats)
    _apply_rule_to_live_slice(match_type, pattern, category, productive_cats)

    return {
        "ok": True,
        "match_type": match_type,
        "pattern": pattern,
        "category": category,
        "is_productive": category in productive_cats,
        "updated_rows": updated_rows,
    }


@app.delete("/api/rules")
def api_delete_rule(
    match_type: str = Query(""),
    pattern: str = Query(...),
):
    deleted = delete_category_rule(match_type, pattern)
    return {"ok": True, "deleted": deleted}

@app.get("/api/rules/audit")
def api_audit_rules():
    return audit_category_rules()


@app.get("/api/rules/export")
def api_export_rule_pack(
    name: str = Query("GhostFlow Rule Pack"),
    description: str = Query(""),
    include_productive: bool = Query(True),
):
    pack = build_rule_pack(
        name=name,
        description=description,
        include_productive_categories=include_productive,
    )
    date_tag = datetime.now().strftime("%Y-%m-%d")
    filename = f"ghostflow_rule_pack_{date_tag}.json"
    return JSONResponse(
        content=pack,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.post("/api/rules/import/preview")
def api_preview_rule_pack(payload: RulePackPreviewPayload):
    try:
        preview = preview_rule_pack_import(
            payload.pack,
            available_categories=AVAILABLE_CATEGORIES,
        )
        return {"ok": True, **preview}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/rules/import")
def api_import_rule_pack(payload: RulePackImportPayload):
    try:
        result = apply_rule_pack_import(
            payload.pack,
            strategy=payload.strategy,
            import_productive_categories=payload.import_productive_categories,
            available_categories=AVAILABLE_CATEGORIES,
        )
        prod_cats = result["productive_categories"]
        if result["productive_categories_updated"]:
            prod_set = set(prod_cats)
            with engine._lock:
                live = engine._current_slice
                if live and not live.get("is_idle"):
                    live["is_productive"] = live.get("category", "Other") in prod_set
        for rule in result["applied_rules"]:
            _apply_rule_to_live_slice(
                rule["match_type"],
                rule["pattern"],
                rule["category"],
                prod_cats,
            )
        return {"ok": True, **result}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

@app.get("/api/settings")
def api_get_settings():
    current = load_settings()
    return {
        **current,
        "available_categories": AVAILABLE_CATEGORIES,
        "default_productive_categories": DEFAULT_PRODUCTIVE_CATEGORIES,
    }


@app.post("/api/settings")
def api_update_settings(payload: SettingsPayload):
    current = load_settings()
    updates = payload.model_dump(exclude_none=True)
    recalculated_rows = 0

    if "idle_threshold_sec" in updates:
        updates["idle_threshold_sec"] = max(30, min(3600, int(updates["idle_threshold_sec"])))
    if "daily_recreational_budget_min" in updates:
        updates["daily_recreational_budget_min"] = max(
            5, min(720, int(updates["daily_recreational_budget_min"]))
        )
    if "distraction_streak_alert_min" in updates:
        updates["distraction_streak_alert_min"] = max(
            3, min(180, int(updates["distraction_streak_alert_min"]))
        )
    if "productive_categories" in updates:
        cleaned_cats = list(
            dict.fromkeys(str(c).strip() for c in updates["productive_categories"] if str(c).strip())
        )
        if not cleaned_cats:
            raise HTTPException(status_code=400, detail="Select at least one productive category")
        updates["productive_categories"] = cleaned_cats

    current.update(updates)
    save_settings(current)

    if "productive_categories" in updates:
        recalculated_rows = _recalculate_productivity(current["productive_categories"])

    return {
        **current,
        "available_categories": AVAILABLE_CATEGORIES,
        "default_productive_categories": DEFAULT_PRODUCTIVE_CATEGORIES,
        "recalculated_rows": recalculated_rows,
    }


@app.get("/api/export")
def api_export(
    fmt: str = Query("json", alias="format"),
    range_type: str = Query("all", alias="range"),
    scope: str = Query("activity"),
):
    fmt_clean = (fmt or "json").strip().lower()
    if fmt_clean not in ("json", "csv"):
        raise HTTPException(status_code=400, detail="format must be 'json' or 'csv'")

    scope_clean = (scope or "activity").strip().lower()
    if scope_clean not in ("activity", "youtube"):
        raise HTTPException(status_code=400, detail="scope must be 'activity' or 'youtube'")

    range_clean = (range_type or "all").strip().lower()
    if range_clean not in ("today", "yesterday", "week", "month", "all"):
        range_clean = "all"

    start_ts, end_ts, include_live = _resolve_range(range_clean)
    date_tag = datetime.now().strftime("%Y-%m-%d")
    filename = f"ghostflow_{scope_clean}_{range_clean}_{date_tag}.{fmt_clean}"

    if scope_clean == "youtube":
        summary = get_analytics_summary(start_ts, end_ts)
        if include_live:
            summary = _merge_live_slice(summary, start_ts, end_ts)
        settings = load_settings()
        rules = get_custom_rules()
        yt = _build_youtube_analytics(
            summary.get("videos", []),
            rules=rules,
            productive_cats=settings.get("productive_categories", DEFAULT_PRODUCTIVE_CATEGORIES),
        )
        videos = summary.get("videos", [])

        if fmt_clean == "csv":
            buf = io.StringIO()
            fieldnames = [
                "content_id",
                "title",
                "channel",
                "content_type",
                "category",
                "is_productive",
                "watch_sec",
                "watch_min",
                "last_watched",
            ]
            writer = csv.DictWriter(buf, fieldnames=fieldnames)
            writer.writeheader()
            for v in videos:
                watch_sec = float(v.get("watch_sec") or 0.0)
                writer.writerow({
                    "content_id": v.get("content_id", ""),
                    "title": v.get("title", ""),
                    "channel": v.get("channel", "") or "Unknown Channel",
                    "content_type": v.get("content_type", "youtube_video"),
                    "category": v.get("category", "Entertainment"),
                    "is_productive": "Yes" if v.get("is_productive") else "No",
                    "watch_sec": round(watch_sec, 1),
                    "watch_min": round(watch_sec / 60.0, 2),
                    "last_watched": _fmt_iso(float(v.get("last_watched") or 0.0)),
                })
            return Response(
                content="\ufeff" + buf.getvalue(),
                media_type="text/csv; charset=utf-8",
                headers={"Content-Disposition": f'attachment; filename="{filename}"'},
            )

        return JSONResponse(
            content={
                "exported_at": datetime.now().isoformat(),
                "range": range_clean,
                "scope": "youtube",
                "summary": yt,
                "videos": videos,
            },
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    conn = get_connection()
    if range_clean == "all":
        rows = conn.execute("SELECT * FROM activity_intervals ORDER BY start_ts DESC").fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM activity_intervals WHERE start_ts >= ? AND start_ts < ? ORDER BY start_ts DESC",
            (start_ts, end_ts),
        ).fetchall()
    conn.close()

    intervals = [dict(r) for r in rows]
    if include_live:
        live = engine.get_current_slice_copy()
        if live and live.get("duration_sec", 0) >= 1.0 and start_ts <= live["start_ts"] < end_ts:
            intervals.insert(0, {
                "id": -1,
                **live,
                "is_productive": 1 if live.get("is_productive") else 0,
                "is_idle": 1 if live.get("is_idle") else 0,
            })

    if fmt_clean == "csv":
        buf = io.StringIO()
        fieldnames = [
            "start_time",
            "end_time",
            "duration_sec",
            "duration_min",
            "app_name",
            "domain",
            "category",
            "is_productive",
            "is_idle",
            "content_type",
            "content_title",
            "content_channel",
            "window_title",
            "mouse_clicks",
            "keypresses",
        ]
        writer = csv.DictWriter(buf, fieldnames=fieldnames)
        writer.writeheader()
        for it in intervals:
            dur = float(it.get("duration_sec") or 0.0)
            writer.writerow({
                "start_time": _fmt_iso(float(it.get("start_ts") or 0.0)),
                "end_time": _fmt_iso(float(it.get("end_ts") or 0.0)),
                "duration_sec": round(dur, 1),
                "duration_min": round(dur / 60.0, 2),
                "app_name": it.get("app_name", ""),
                "domain": it.get("domain", ""),
                "category": it.get("category", "Other"),
                "is_productive": "Yes" if it.get("is_productive") else "No",
                "is_idle": "Yes" if it.get("is_idle") else "No",
                "content_type": it.get("content_type", ""),
                "content_title": it.get("content_title", ""),
                "content_channel": it.get("content_channel", ""),
                "window_title": it.get("window_title", ""),
                "mouse_clicks": int(it.get("mouse_clicks") or 0),
                "keypresses": int(it.get("keypresses") or 0),
            })
        return Response(
            content="\ufeff" + buf.getvalue(),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    insights = _compute_focus_insights(start_ts, end_ts, include_live=include_live)
    return JSONResponse(
        content={
            "exported_at": datetime.now().isoformat(),
            "range": range_clean,
            "scope": "activity",
            "insights": insights,
            "intervals": intervals,
        },
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.delete("/api/data")
def api_clear_data():
    clear_all_data()
    engine.reset_current()
    return {"ok": True}


def _get_db_path() -> Path:
    conn = get_connection()
    try:
        rows = conn.execute("PRAGMA database_list").fetchall()
        for r in rows:
            if r[1] == "main" and r[2]:
                return Path(r[2])
    finally:
        conn.close()
    raise RuntimeError("Active SQLite database path could not be resolved.")


def _get_settings_path(db_path: Path) -> Path | None:
    for attr in ("SETTINGS_PATH", "SETTINGS_FILE", "CONFIG_PATH", "CONFIG_FILE"):
        val = getattr(core_config, attr, None)
        if val:
            return Path(val)
    for candidate in ("settings.json", "config.json"):
        path = db_path.parent / candidate
        if path.exists():
            return path
    return db_path.parent / "settings.json"


@app.get("/api/snapshots")
def api_list_snapshots():
    db_path = _get_db_path()
    return {"snapshots": list_snapshots(db_path)}


@app.post("/api/snapshots")
def api_create_snapshot(payload: SnapshotCreatePayload):
    try:
        db_path = _get_db_path()
        settings_path = _get_settings_path(db_path) if payload.include_settings else None
        snap = create_snapshot(
            db_path=db_path,
            settings_path=settings_path,
            note=payload.note,
        )
        return {"ok": True, "snapshot": snap}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/snapshots/restore")
def api_restore_snapshot(payload: SnapshotRestorePayload):
    db_path = _get_db_path()
    settings_path = _get_settings_path(db_path)
    was_paused = bool(engine.get_live_status().get("paused", False))
    try:
        if not was_paused:
            engine.set_paused(True)
        result = restore_snapshot(
            db_path=db_path,
            filename=payload.filename,
            settings_path=settings_path,
            restore_settings=payload.restore_settings,
        )
        engine.reset_current()
        return {"ok": True, **result}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))
    finally:
        if not was_paused:
            engine.set_paused(False)


@app.delete("/api/snapshots/{filename}")
def api_delete_snapshot(filename: str):
    try:
        db_path = _get_db_path()
        return {"ok": True, **delete_snapshot(db_path, filename)}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

@app.get("/api/cognitive/nback/stats")
def api_nback_stats(limit: int = Query(30, ge=5, le=100)):
    return get_dual_nback_stats(limit=limit)


@app.post("/api/cognitive/nback/sessions")
def api_record_nback_session(payload: DualNBackSessionPayload):
    try:
        result = record_dual_nback_session(payload.model_dump(exclude_none=True))
        return {"ok": True, **result}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/cognitive/nback/sessions/{session_id}/sprint")
def api_mark_nback_sprint(session_id: int):
    updated = mark_session_launched_sprint(session_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Session not found")
    return {"ok": True, "session_id": session_id, "launched_sprint": True}


@app.delete("/api/cognitive/nback/sessions/{session_id}")
def api_delete_nback_session(session_id: int):
    deleted = delete_cognitive_session(session_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Session not found")
    return {"ok": True, "deleted": True}

@app.websocket("/ws/extension")
async def extension_ws(websocket: WebSocket):
    await websocket.accept()
    client_id = str(uuid.uuid4())
    try:
        while True:
            data = await websocket.receive_json()
            if isinstance(data, dict):
                engine.update_browser_state(data, client_id=client_id)
    except WebSocketDisconnect:
        engine.clear_browser_state(client_id=client_id)
    except Exception:
        engine.clear_browser_state(client_id=client_id)


@app.get("/")
def serve_index():
    return FileResponse(UI_DIR / "index.html")


if UI_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(UI_DIR)), name="static")