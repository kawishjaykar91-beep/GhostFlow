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
    "productive_categories": [
        "Programming",
        "Education",
        "Technology",
        "Research",
        "Research",
        "Productivity",
        "Creative Work"
    ]
}


def load_settings() -> dict:
    if not SETTINGS_PATH.exists():
        save_settings(DEFAULT_SETTINGS)
        return DEFAULT_SETTINGS.copy()
    try:
        with open(SETTINGS_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
        merged = DEFAULT_SETTINGS.copy()
        merged.update(data)
        return merged
    except Exception:
        return DEFAULT_SETTINGS.copy()


def save_settings(settings: dict) -> None:
    with open(SETTINGS_PATH, "w", encoding="utf-8") as f:
        json.dump(settings, f, indent=2)