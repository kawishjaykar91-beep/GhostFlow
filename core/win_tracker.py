import ctypes
from ctypes import wintypes
import re
import psutil

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32


class LASTINPUTINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.UINT),
        ("dwTime", wintypes.DWORD),
    ]


BROWSER_EXECUTABLES = {
    "msedge.exe",
    "chrome.exe",
    "brave.exe",
    "comet.exe",
    "perplexity.exe",
    "dia.exe",
    "atlas.exe",
    "opera.exe",
    "opera_gx.exe",
    "vivaldi.exe",
    "firefox.exe",
    "arc.exe",
    "zen.exe",
    "waterfox.exe",
    "librewolf.exe",
    "floorp.exe",
    "chromium.exe",
    "thorium.exe",
    "tor.exe",
    "browser.exe",
    "yandex.exe",
    "whale.exe",
    "sidekick.exe",
    "helium.exe",
    "maxthon.exe",
    "qutebrowser.exe",
    "palemoon.exe",
    "ucbrowser.exe",
}

BROWSER_NAME_TOKENS = (
    "comet",
    "chrome",
    "chromium",
    "edge",
    "brave",
    "firefox",
    "opera",
    "vivaldi",
    "browser",
    "waterfox",
    "librewolf",
    "floorp",
    "thorium",
    "zen",
)

NON_BROWSER_EXECUTABLES = {
    "code.exe",
    "cursor.exe",
    "pycharm64.exe",
    "idea64.exe",
    "devenv.exe",
    "windowsterminal.exe",
    "powershell.exe",
    "pwsh.exe",
    "cmd.exe",
    "explorer.exe",
    "python.exe",
    "pythonw.exe",
    "discord.exe",
    "slack.exe",
    "spotify.exe",
    "notion.exe",
    "obsidian.exe",
}

BROWSER_TITLE_SUFFIXES = (
    " - Microsoft Edge",
    " - Work - Microsoft Edge",
    " - Personal - Microsoft Edge",
    " - Google Chrome",
    " - Brave",
    " - Comet",
    " — Comet",
    " - Perplexity Comet",
    " - Dia",
    " — Mozilla Firefox",
    " - Mozilla Firefox",
    " - Opera",
    " - Opera GX",
    " - Vivaldi",
    " - Arc",
    " — Zen Browser",
    " - Zen Browser",
    " - Chromium",
)

ZERO_WIDTH_RE = re.compile(r"[\u200b\u200c\u200d\ufeff]")
EDGE_PROFILE_RE = re.compile(r"\s+and\s+\d+\s+more\s+pages?\s*[-–—]\s*.*$", re.IGNORECASE)
NOTIF_PREFIX_RE = re.compile(r"^\(\d+\)\s*")
YT_MUSIC_RE = re.compile(
    r"^(?P<title>.+?)\s*[-–—]\s*YouTube\s+Music(?:\s*[-–—|]\s*.{1,60})?$",
    re.IGNORECASE,
)
YT_VIDEO_RE = re.compile(
    r"^(?P<title>.+)\s*[-–—]\s*YouTube(?:\s*[-–—|]\s*.{1,60})?$",
    re.IGNORECASE,
)
YT_HOME_RE = re.compile(
    r"^YouTube(?:\s*[-–—|]\s*.{1,60})?$",
    re.IGNORECASE,
)
YT_NON_VIDEO_TITLES = {
    "youtube",
    "home",
    "subscriptions",
    "shorts",
    "history",
    "library",
    "watch later",
    "liked videos",
    "playlists",
    "your videos",
    "explore",
    "trending",
    "youtube studio",
}


def _clean_window_title(window_title: str) -> str:
    text = ZERO_WIDTH_RE.sub("", window_title or "").strip()
    return EDGE_PROFILE_RE.sub("", text).strip()


def _looks_like_browser(app_name: str, window_title: str) -> bool:
    app_l = (app_name or "").lower().strip()
    if not app_l or app_l in NON_BROWSER_EXECUTABLES:
        return False
    if app_l in BROWSER_EXECUTABLES:
        return True
    if any(tok in app_l for tok in BROWSER_NAME_TOKENS):
        return True

    cleaned = _clean_window_title(window_title)
    cleaned_l = cleaned.lower()
    if any(cleaned_l.endswith(suf.lower()) for suf in BROWSER_TITLE_SUFFIXES):
        return True
    if YT_VIDEO_RE.match(cleaned) or YT_HOME_RE.match(cleaned) or YT_MUSIC_RE.match(cleaned):
        return True
    return False


def get_idle_seconds() -> float:
    lii = LASTINPUTINFO()
    lii.cbSize = ctypes.sizeof(LASTINPUTINFO)
    if user32.GetLastInputInfo(ctypes.byref(lii)):
        millis = kernel32.GetTickCount() - lii.dwTime
        if millis < 0:
            millis += 2**32
        return millis / 1000.0
    return 0.0


def get_foreground_app() -> dict:
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return {"app_name": "System", "window_title": "", "is_browser": False}

    length = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(length + 1)
    user32.GetWindowTextW(hwnd, buf, length + 1)
    window_title = buf.value.strip()

    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))

    app_name = "Unknown"
    if pid.value:
        try:
            proc = psutil.Process(pid.value)
            app_name = proc.name()
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            app_name = "System"

    if app_name.lower() == "applicationframehost.exe" and window_title:
        app_name = f"{window_title}.exe"

    is_browser = _looks_like_browser(app_name, window_title)
    return {
        "app_name": app_name,
        "window_title": window_title,
        "is_browser": is_browser,
    }


def parse_browser_window_title(window_title: str) -> dict:
    """Universal fallback parser for any browser (including Comet, Chrome, Edge, Brave, Firefox)."""
    title = _clean_window_title(window_title)
    if not title:
        return {"domain": "", "page_title": "", "content_type": "", "content_id": "", "content_title": ""}

    for suffix in BROWSER_TITLE_SUFFIXES:
        if title.lower().endswith(suffix.lower()):
            title = title[: -len(suffix)].strip()
            break

    clean_title = NOTIF_PREFIX_RE.sub("", title).strip()

    music_match = YT_MUSIC_RE.match(clean_title)
    if music_match:
        track = music_match.group("title").strip()
        return {
            "domain": "music.youtube.com",
            "page_title": f"{track} - YouTube Music",
            "content_type": "",
            "content_id": "",
            "content_title": "",
        }

    vid_match = YT_VIDEO_RE.match(clean_title)
    if vid_match:
        video_title = vid_match.group("title").strip()
        if video_title and video_title.lower() not in YT_NON_VIDEO_TITLES:
            slug = re.sub(r"[^a-z0-9]+", "-", video_title.lower()).strip("-")[:60]
            return {
                "domain": "youtube.com",
                "page_title": f"{video_title} - YouTube",
                "content_type": "youtube_video",
                "content_id": f"yt-title:{slug}" if slug else "",
                "content_title": video_title,
            }
        return {
            "domain": "youtube.com",
            "page_title": clean_title,
            "content_type": "",
            "content_id": "",
            "content_title": "",
        }

    if YT_HOME_RE.match(clean_title):
        return {
            "domain": "youtube.com",
            "page_title": "YouTube",
            "content_type": "",
            "content_id": "",
            "content_title": "",
        }

    return {
        "domain": "",
        "page_title": clean_title,
        "content_type": "",
        "content_id": "",
        "content_title": "",
    }