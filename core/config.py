import copy
import os
import json
from pathlib import Path

APP_NAME = "GhostFlow"
SERVER_HOST = "127.0.0.1"
SERVER_PORT = 4173

DATA_DIR = Path(os.environ.get("LOCALAPPDATA", Path.home())) / APP_NAME
DATA_DIR.mkdir(parents=True, exist_ok=True)

DB_PATH = DATA_DIR / "ghostflow.db"
SETTINGS_PATH = DATA_DIR / "settings.json"

DEFAULT_SETTINGS = {
    "idle_threshold_sec": 180,
    "track_ghost_cursor": True,
    "track_incognito": False,
    "focus_guard_enabled": True,
    "daily_recreational_budget_min": 45,
    "distraction_streak_alert_min": 15,
    "productive_categories": [
        "Programming",
        "Education",
        "Science",
        "Technology",
        "Research",
        "Productivity",
        "Creative Work",
    ],
}


def load_settings() -> dict:
    if not SETTINGS_PATH.exists():
        defaults = copy.deepcopy(DEFAULT_SETTINGS)
        save_settings(defaults)
        return defaults
    try:
        with open(SETTINGS_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
        merged = copy.deepcopy(DEFAULT_SETTINGS)
        if isinstance(data, dict):
            merged.update(data)
        cats = merged.get("productive_categories")
        if isinstance(cats, list):
            merged["productive_categories"] = list(dict.fromkeys(cats))
        return merged
    except Exception:
        return copy.deepcopy(DEFAULT_SETTINGS)


def save_settings(settings: dict) -> None:
    with open(SETTINGS_PATH, "w", encoding="utf-8") as f:
        json.dump(settings, f, indent=2)