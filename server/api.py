import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from core.config import load_settings, save_settings
from core.database import (
    get_connection,
    get_analytics_summary,
    get_range_bounds,
    save_category_rule,
    clear_all_data,
)
from core.engine import engine

UI_DIR = Path(__file__).resolve().parent.parent / "ui"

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
    productive_categories: list[str] | None = None


def _build_youtube_analytics(videos: list[dict]) -> dict:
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
        ch = (v.get("channel") or "").strip() or "Unknown Channel"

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

        if ch not in channel_map:
            channel_map[ch] = {
                "channel": ch,
                "watch_sec": 0.0,
                "video_count": 0,
                "category": cat,
            }
        channel_map[ch]["watch_sec"] = round(channel_map[ch]["watch_sec"] + sec, 1)
        channel_map[ch]["video_count"] += 1

    categories = sorted(cat_map.values(), key=lambda x: x["total_sec"], reverse=True)
    channels = sorted(channel_map.values(), key=lambda x: x["watch_sec"], reverse=True)[:10]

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
    return engine.get_live_status()


@app.get("/api/summary")
def api_summary(range_type: str = Query("today", alias="range")):
    now = datetime.now()
    if range_type == "yesterday":
        start_ts, end_ts = get_range_bounds(1)
    elif range_type == "week":
        start_day = (now - timedelta(days=6)).replace(hour=0, minute=0, second=0, microsecond=0)
        start_ts, end_ts = start_day.timestamp(), now.timestamp() + 1.0
    elif range_type == "month":
        start_day = (now - timedelta(days=29)).replace(hour=0, minute=0, second=0, microsecond=0)
        start_ts, end_ts = start_day.timestamp(), now.timestamp() + 1.0
    else:
        start_ts, _ = get_range_bounds(0)
        end_ts = time.time() + 1.0

    summary = get_analytics_summary(start_ts, end_ts)
    if range_type in ("today", "week", "month"):
        summary = _merge_live_slice(summary, start_ts, end_ts)
    summary["youtube"] = _build_youtube_analytics(summary.get("videos", []))
    return summary


@app.get("/api/trends")
def api_trends(days: int = 7):
    days = max(2, min(days, 30))
    now = datetime.now()
    result = []

    for offset in range(days - 1, -1, -1):
        day_dt = (now - timedelta(days=offset)).replace(hour=0, minute=0, second=0, microsecond=0)
        start_ts = day_dt.timestamp()
        end_ts = (day_dt + timedelta(days=1)).timestamp()
        data = get_analytics_summary(start_ts, end_ts)
        if offset == 0:
            data = _merge_live_slice(data, start_ts, end_ts)
        result.append({
            "date": day_dt.strftime("%a %d"),
            "active_min": round(data["totals"]["active_sec"] / 60.0, 1),
            "productive_min": round(data["totals"]["productive_sec"] / 60.0, 1),
            "recreational_min": round(data["totals"]["recreational_sec"] / 60.0, 1),
        })

    return {"days": result}


@app.post("/api/pause")
def api_pause(payload: PausePayload):
    engine.set_paused(payload.paused)
    return {"paused": payload.paused}


@app.post("/api/rules")
def api_save_rule(payload: RulePayload):
    settings = load_settings()
    save_category_rule(
        payload.match_type,
        payload.pattern,
        payload.category,
        settings.get("productive_categories", []),
    )
    return {"ok": True}


@app.get("/api/settings")
def api_get_settings():
    return load_settings()


@app.post("/api/settings")
def api_update_settings(payload: SettingsPayload):
    current = load_settings()
    updates = payload.model_dump(exclude_none=True)
    current.update(updates)
    save_settings(current)
    return current


@app.get("/api/export")
def api_export():
    conn = get_connection()
    rows = conn.execute("SELECT * FROM activity_intervals ORDER BY start_ts DESC").fetchall()
    conn.close()
    return JSONResponse(
        content={"exported_at": datetime.now().isoformat(), "intervals": [dict(r) for r in rows]},
        headers={"Content-Disposition": "attachment; filename=ghostflow_export.json"},
    )


@app.delete("/api/data")
def api_clear_data():
    clear_all_data()
    engine.reset_current()
    return {"ok": True}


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