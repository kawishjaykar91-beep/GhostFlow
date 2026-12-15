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
    "msedge_proxy.exe",
    "chrome.exe",
    "chrome_proxy.exe",
    "brave.exe",
    "brave_proxy.exe",
    "pwahelper.exe",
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
    "pwahelper",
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

BROWSER_SUFFIX_RE = re.compile(
    r"\s*[-–—]\s*"
    r"(?:(?:Work|Personal|Guest|InPrivate|Incognito|Profile\s+\d+)\s*[-–—]\s*)?"
    r"(?:Microsoft\s+Edge|Google\s+Chrome|Perplexity\s+Comet|Comet|Brave|"
    r"Mozilla\s+Firefox|Firefox|Opera\s+GX|Opera|Vivaldi|Arc|Zen\s+Browser|"
    r"Chromium|Dia|Atlas|Thorium|Waterfox|LibreWolf|Floorp|Yandex|Whale|"
    r"Sidekick|Helium|Maxthon|Tor\s+Browser|UC\s+Browser)\s*$",
    re.IGNORECASE,
)

ZERO_WIDTH_RE = re.compile(r"[\u200b\u200c\u200d\ufeff]")
EDGE_PROFILE_RE = re.compile(r"\s+and\s+\d+\s+more\s+pages?\s*[-–—]\s*.*$", re.IGNORECASE)
NOTIF_PREFIX_RE = re.compile(r"^\(\d+\)\s*")
YT_LEADING_PREFIX_RE = re.compile(r"^YouTube\s*[-–—]\s*", re.IGNORECASE)
PROFILE_ONLY_RE = re.compile(r"^(?:profile\s+\d+|work|personal|guest|inprivate|incognito)$", re.IGNORECASE)

YT_MUSIC_RE = re.compile(
    r"^(?:YouTube\s+Music\s*[-–—]\s*(?P<pwa_title>.+)|(?P<title>.+?)\s*[-–—]\s*YouTube\s+Music)$",
    re.IGNORECASE,
)
YT_VIDEO_RE = re.compile(
    r"^(?P<title>.+)\s*[-–—]\s*YouTube$",
    re.IGNORECASE,
)
YT_PWA_VIDEO_RE = re.compile(
    r"^YouTube\s*[-–—]\s*(?P<pwa_title>.+)$",
    re.IGNORECASE,
)
YT_HOME_RE = re.compile(
    r"^YouTube$",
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
    "youtube music",
    "microsoft edge",
    "google chrome",
    "brave",
    "comet",
    "perplexity comet",
    "mozilla firefox",
    "firefox",
    "opera",
    "opera gx",
    "vivaldi",
    "arc",
    "zen",
    "zen browser",
    "chromium",
    "dia",
    "atlas",
}


def _clean_window_title(window_title: str) -> str:
    text = ZERO_WIDTH_RE.sub("", window_title or "").strip()
    return EDGE_PROFILE_RE.sub("", text).strip()


def _strip_browser_suffix(title: str) -> str:
    cleaned = title
    for _ in range(2):
        updated = BROWSER_SUFFIX_RE.sub("", cleaned).strip()
        if updated == cleaned:
            break
        cleaned = updated
    return cleaned


def _looks_like_browser(app_name: str, window_title: str) -> bool:
    app_l = (app_name or "").lower().strip()
    if not app_l or app_l in NON_BROWSER_EXECUTABLES:
        return False
    if app_l in BROWSER_EXECUTABLES:
        return True
    if any(tok in app_l for tok in BROWSER_NAME_TOKENS):
        return True

    cleaned = _clean_window_title(window_title)
    if BROWSER_SUFFIX_RE.search(cleaned):
        return True

    core = NOTIF_PREFIX_RE.sub("", _strip_browser_suffix(cleaned)).strip()
    if (
        YT_VIDEO_RE.match(core)
        or YT_PWA_VIDEO_RE.match(core)
        or YT_HOME_RE.match(core)
        or YT_MUSIC_RE.match(core)
    ):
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


def _is_non_video_title(candidate: str) -> bool:
    low = (candidate or "").strip().lower()
    if not low:
        return True
    if low in YT_NON_VIDEO_TITLES:
        return True
    if PROFILE_ONLY_RE.match(low):
        return True
    return False


def parse_browser_window_title(window_title: str) -> dict:
    """Universal fallback parser for any browser tab or installed YouTube PWA."""
    title = _clean_window_title(window_title)
    if not title:
        return {"domain": "", "page_title": "", "content_type": "", "content_id": "", "content_title": ""}

    title = _strip_browser_suffix(title)
    clean_title = NOTIF_PREFIX_RE.sub("", title).strip()

    music_match = YT_MUSIC_RE.match(clean_title)
    if music_match:
        track = (music_match.group("title") or music_match.group("pwa_title") or "").strip()
        track = NOTIF_PREFIX_RE.sub("", track).strip()
        return {
            "domain": "music.youtube.com",
            "page_title": f"{track} - YouTube Music" if track else "YouTube Music",
            "content_type": "",
            "content_id": "",
            "content_title": "",
        }

    video_title = ""
    is_yt_match = False

    vid_match = YT_VIDEO_RE.match(clean_title)
    if vid_match:
        is_yt_match = True
        video_title = vid_match.group("title").strip()
        video_title = YT_LEADING_PREFIX_RE.sub("", video_title).strip()
        video_title = NOTIF_PREFIX_RE.sub("", video_title).strip()
    else:
        pwa_match = YT_PWA_VIDEO_RE.match(clean_title)
        if pwa_match:
            is_yt_match = True
            video_title = pwa_match.group("pwa_title").strip()
            video_title = NOTIF_PREFIX_RE.sub("", video_title).strip()

    if is_yt_match:
        if not _is_non_video_title(video_title):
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
            "page_title": "YouTube",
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