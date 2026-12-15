import re
import threading
import time
from datetime import datetime
from core.config import load_settings
from core.database import insert_interval
from core.classifier import classify_activity
from core.win_tracker import (
    get_foreground_app,
    get_idle_seconds,
    parse_browser_window_title,
    NON_BROWSER_EXECUTABLES,
)
from core.ghost_cursor import GhostCursorMonitor

NOTIF_PREFIX_RE = re.compile(r"^\(\d+\)\s*")
PWA_YT_PREFIX_RE = re.compile(r"^youtube\s*[-–—]\s*", re.IGNORECASE)
TAB_YT_SUFFIX_RE = re.compile(r"\s*[-–—]\s*youtube$", re.IGNORECASE)
WHITESPACE_RE = re.compile(r"\s+")
CLIENT_TIMEOUT_SEC = 25.0

BARE_BROWSER_TITLES = {
    "",
    "new tab",
    "untitled",
    "comet",
    "perplexity comet",
    "arc",
    "dia",
    "microsoft edge",
    "google chrome",
    "brave",
    "mozilla firefox",
    "opera",
    "opera gx",
    "vivaldi",
    "zen browser",
    "chromium",
}

GENERIC_YT_TITLES = {"", "youtube", "shorts", "home", "subscriptions"}


def _normalize_domain(domain: str) -> str:
    d = (domain or "").strip().lower()
    if d.startswith("www."):
        d = d[4:]
    if d in ("m.youtube.com", "youtu.be"):
        return "youtube.com"
    return d


def _normalize_title(text: str) -> str:
    if not text:
        return ""
    cleaned = NOTIF_PREFIX_RE.sub("", text.strip())
    cleaned = PWA_YT_PREFIX_RE.sub("", cleaned)
    cleaned = NOTIF_PREFIX_RE.sub("", cleaned.strip())
    cleaned = TAB_YT_SUFFIX_RE.sub("", cleaned)
    cleaned = cleaned.rstrip(".… ").strip()
    return WHITESPACE_RE.sub(" ", cleaned).lower()


def _domain_root(domain: str) -> str:
    parts = [p for p in (domain or "").lower().split(".") if p and p != "www"]
    if len(parts) >= 2:
        return parts[-2]
    return parts[0] if parts else ""


def _is_bare_browser_title(app_name: str, normalized_title: str) -> bool:
    if normalized_title in BARE_BROWSER_TITLES:
        return True
    stem = (app_name or "").lower().removesuffix(".exe").strip()
    return bool(stem and normalized_title == stem)


def _titles_overlap(a: str, b: str) -> int:
    if not a or not b:
        return 0
    if a == b:
        return 100
    if a in b or b in a:
        return 80
    if len(a) >= 12 and a[:18] in b:
        return 60
    if len(b) >= 12 and b[:18] in a:
        return 60
    return 0


class ActivityEngine:
    def __init__(self):
        self._lock = threading.Lock()
        self._running = False
        self._paused = False
        self._thread = None
        self.cursor_monitor = GhostCursorMonitor()

        self._browser_clients: dict[str, dict] = {}
        self._current_slice = None

    def start(self) -> None:
        if self._running:
            return
        self._running = True
        settings = load_settings()
        self.cursor_monitor.set_enabled(settings.get("track_ghost_cursor", True))
        self.cursor_monitor.start()

        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._running = False
        with self._lock:
            self._commit_current_slice(time.time())
        self.cursor_monitor.stop()

    def set_paused(self, paused: bool) -> None:
        with self._lock:
            if paused and not self._paused:
                self._commit_current_slice(time.time())
            self._paused = paused

    def reset_current(self) -> None:
        with self._lock:
            self._current_slice = None
            self.cursor_monitor.flush()

    def update_browser_state(self, payload: dict, client_id: str = "default") -> None:
        now = time.time()
        with self._lock:
            state = self._browser_clients.get(
                client_id,
                {
                    "last_ping": 0.0,
                    "last_change": 0.0,
                    "is_incognito": False,
                    "domain": "",
                    "page_title": "",
                    "content_type": "",
                    "content_id": "",
                    "content_title": "",
                    "content_channel": "",
                    "content_meta": "",
                    "is_short": False,
                    "is_playing": False,
                },
            )
            changed = False
            for key in (
                "is_incognito",
                "domain",
                "page_title",
                "content_type",
                "content_id",
                "content_title",
                "content_channel",
                "content_meta",
                "is_short",
                "is_playing",
            ):
                if key in payload:
                    val = _normalize_domain(payload[key]) if key == "domain" else payload[key]
                    if state.get(key) != val:
                        state[key] = val
                        changed = True

            state["last_ping"] = now
            if changed or state["last_change"] == 0.0:
                state["last_change"] = now
            self._browser_clients[client_id] = state

    def clear_browser_state(self, client_id: str = "default") -> None:
        with self._lock:
            self._browser_clients.pop(client_id, None)

    def _get_alive_clients(self, now: float) -> list[dict]:
        stale_ids = [
            cid
            for cid, st in self._browser_clients.items()
            if (now - st.get("last_ping", 0.0)) >= CLIENT_TIMEOUT_SEC
        ]
        for cid in stale_ids:
            self._browser_clients.pop(cid, None)
        return list(self._browser_clients.values())

    def _match_browser_client(
        self,
        now: float,
        app_name: str,
        is_browser: bool,
        window_title: str,
        fallback: dict,
    ) -> dict | None:
        if (app_name or "").lower().strip() in NON_BROWSER_EXECUTABLES:
            return None

        alive = self._get_alive_clients(now)
        if not alive:
            return None

        win_l = (window_title or "").lower()
        fb_title_n = _normalize_title(fallback.get("page_title", "") or window_title)
        fb_content_n = _normalize_title(fallback.get("content_title", ""))
        fb_domain = _normalize_domain(fallback.get("domain", ""))
        fb_is_generic_yt = fb_domain == "youtube.com" and fb_title_n in GENERIC_YT_TITLES

        best_client = None
        best_score = 0
        best_change = -1.0

        for st in alive:
            score = 0
            ext_title_n = _normalize_title(st.get("page_title", ""))
            ext_content_n = _normalize_title(st.get("content_title", ""))
            ext_domain = _normalize_domain(st.get("domain", ""))
            ext_is_yt = ext_domain == "youtube.com" or ext_domain.endswith(".youtube.com")

            title_score = max(
                _titles_overlap(ext_title_n, fb_title_n),
                _titles_overlap(ext_content_n, fb_title_n),
                _titles_overlap(ext_content_n, fb_content_n),
            )
            score += title_score

            if fb_domain == "youtube.com" and ext_is_yt:
                if title_score > 0:
                    score += 40
                elif fb_is_generic_yt or ext_title_n in GENERIC_YT_TITLES:
                    score += 45
                    if st.get("is_playing"):
                        score += 20
                # If both sides have distinct non-generic video titles with zero overlap,
                # do not match (prevents cross-browser YouTube collisions).

            root = _domain_root(ext_domain)
            if root and root != "youtube" and len(root) >= 3 and root in fb_title_n:
                score += 25

            if score > 0 and st.get("is_incognito") and any(
                tok in win_l for tok in ("inprivate", "incognito", "private")
            ):
                score += 30

            if score > 0 and st.get("is_playing"):
                score += 10

            st_change = st.get("last_change", 0.0)
            if score > best_score or (score == best_score and score > 0 and st_change > best_change):
                best_score = score
                best_change = st_change
                best_client = st

        if best_score >= 60:
            return best_client
        if is_browser and best_score >= 25:
            return best_client

        # Minimal-titlebar browsers (e.g. Comet/Arc showing only "Comet" or fullscreen)
        if is_browser and _is_bare_browser_title(app_name, fb_title_n):
            if len(alive) == 1:
                return alive[0]
            playing = [c for c in alive if c.get("is_playing")]
            if len(playing) == 1:
                return playing[0]
            return max(alive, key=lambda c: c.get("last_change", 0.0))

        return None

    def get_current_slice_copy(self) -> dict | None:
        with self._lock:
            if self._current_slice is None:
                return None
            return dict(self._current_slice)

    def get_live_status(self) -> dict:
        with self._lock:
            alive = self._get_alive_clients(time.time())
            return {
                "paused": self._paused,
                "extension_connected": len(alive) > 0,
                "connected_browsers": len(alive),
                "current_activity": dict(self._current_slice) if self._current_slice else None,
            }

    def _build_state_snapshot(self, settings: dict, now: float) -> dict:
        fg = get_foreground_app()
        app_name = fg["app_name"]
        window_title = fg["window_title"]
        is_non_browser = app_name.lower().strip() in NON_BROWSER_EXECUTABLES

        fallback = {} if is_non_browser else parse_browser_window_title(window_title)
        matched_client = self._match_browser_client(
            now=now,
            app_name=app_name,
            is_browser=fg["is_browser"],
            window_title=window_title,
            fallback=fallback,
        )

        app_is_browser = fg["is_browser"] or (matched_client is not None)

        ext_has_yt = bool(
            matched_client
            and matched_client.get("content_type") == "youtube_video"
            and matched_client.get("content_id")
        )
        ext_domain_l = _normalize_domain(matched_client.get("domain", "") if matched_client else "")
        ext_is_yt_domain = ext_domain_l == "youtube.com" or ext_domain_l.endswith(".youtube.com")
        ext_title_fb = (
            parse_browser_window_title(matched_client.get("page_title", ""))
            if (matched_client and ext_is_yt_domain and not ext_has_yt)
            else {}
        )

        base_threshold = settings.get("idle_threshold_sec", 180)
        if ext_has_yt:
            watching_media = bool(matched_client.get("is_playing"))
            media_idle_floor = 1800
        elif matched_client and ext_is_yt_domain:
            watching_media = bool(
                matched_client.get("is_playing")
                or ext_title_fb.get("content_type") == "youtube_video"
                or fallback.get("content_type") == "youtube_video"
            )
            media_idle_floor = 1200
        elif matched_client:
            watching_media = bool(matched_client.get("is_playing"))
            media_idle_floor = 1800
        elif app_is_browser and fallback.get("content_type") == "youtube_video":
            watching_media = True
            media_idle_floor = 1200
        else:
            watching_media = False
            media_idle_floor = base_threshold

        idle_sec = get_idle_seconds()
        effective_threshold = max(base_threshold, media_idle_floor) if watching_media else base_threshold

        if idle_sec >= effective_threshold:
            return {
                "app_name": "Idle",
                "window_title": "User Inactive",
                "domain": "",
                "page_title": "",
                "content_type": "",
                "content_id": "",
                "content_title": "",
                "content_channel": "",
                "category": "Idle",
                "is_productive": False,
                "is_idle": True,
                "mouse_clicks": 0,
                "keypresses": 0,
            }

        domain = ""
        page_title = ""
        content_type = ""
        content_id = ""
        content_title = ""
        content_channel = ""
        content_meta = ""

        if app_is_browser:
            if matched_client is not None:
                if matched_client.get("is_incognito") and not settings.get("track_incognito", False):
                    domain = "private-browsing"
                    page_title = "Private Window"
                else:
                    domain = _normalize_domain(
                        matched_client.get("domain", "") or fallback.get("domain", "")
                    )
                    page_title = matched_client.get("page_title", "") or fallback.get("page_title", "")

                    if ext_has_yt:
                        if matched_client.get("is_playing"):
                            content_type = (
                                "youtube_short"
                                if matched_client.get("is_short")
                                else "youtube_video"
                            )
                            content_id = matched_client.get("content_id", "")
                            content_title = (
                                matched_client.get("content_title", "")
                                or fallback.get("content_title", "")
                            )
                            content_channel = matched_client.get("content_channel", "")
                            content_meta = matched_client.get("content_meta", "")
                    elif ext_is_yt_domain:
                        yt_fb = (
                            ext_title_fb
                            if ext_title_fb.get("content_type") == "youtube_video"
                            else fallback
                        )
                        if yt_fb.get("content_type") == "youtube_video" and yt_fb.get("content_id"):
                            content_type = "youtube_video"
                            content_id = yt_fb.get("content_id", "")
                            content_title = yt_fb.get("content_title", "")
            elif fallback:
                win_l = window_title.lower()
                is_private_win = any(
                    tok in win_l for tok in ("inprivate", "incognito", "private browsing")
                )
                if is_private_win and not settings.get("track_incognito", False):
                    domain = "private-browsing"
                    page_title = "Private Window"
                else:
                    domain = _normalize_domain(fallback.get("domain", ""))
                    page_title = fallback.get("page_title", "")
                    if fallback.get("content_type") == "youtube_video" and fallback.get("content_id"):
                        content_type = "youtube_video"
                        content_id = fallback.get("content_id", "")
                        content_title = fallback.get("content_title", "")

        category, is_productive = classify_activity(
            app_name=app_name,
            window_title=window_title,
            domain=domain,
            page_title=page_title,
            content_id=content_id,
            content_title=content_title,
            content_channel=content_channel,
            content_meta=content_meta,
            productive_cats=settings.get("productive_categories"),
        )

        return {
            "app_name": app_name,
            "window_title": window_title,
            "domain": domain,
            "page_title": page_title,
            "content_type": content_type,
            "content_id": content_id,
            "content_title": content_title,
            "content_channel": content_channel,
            "category": category,
            "is_productive": is_productive,
            "is_idle": False,
            "mouse_clicks": 0,
            "keypresses": 0,
        }

    @staticmethod
    def _is_same_activity(a: dict, b: dict) -> bool:
        keys = ("app_name", "domain", "content_type", "content_id", "category", "is_idle")
        return all(a.get(k) == b.get(k) for k in keys)

    @staticmethod
    def _is_metadata_refinement(current: dict, snapshot: dict, now: float) -> bool:
        """Avoid splitting a fresh YouTube slice while title/channel/meta/extension ID finish loading."""
        if current.get("is_idle") or snapshot.get("is_idle"):
            return False
        if current.get("domain") != "youtube.com" or snapshot.get("domain") != "youtube.com":
            return False
        if current.get("app_name") != snapshot.get("app_name"):
            return False

        cur_id = current.get("content_id", "")
        snap_id = snapshot.get("content_id", "")
        if not cur_id or not snap_id:
            return False

        age = now - current["start_ts"]

        if cur_id == snap_id:
            if age <= 15.0:
                return True
            if not current.get("content_channel") and snapshot.get("content_channel"):
                return True
            return False

        if age <= 12.0 and cur_id.startswith("yt-title:") and snap_id.startswith("yt:"):
            cur_t = _normalize_title(current.get("content_title", ""))
            snap_t = _normalize_title(snapshot.get("content_title", ""))
            if _titles_overlap(cur_t, snap_t) >= 60:
                return True

        return False

    def _commit_current_slice(self, end_ts: float) -> None:
        if self._current_slice is None:
            return
        self._current_slice["end_ts"] = end_ts
        self._current_slice["duration_sec"] = max(0.0, end_ts - self._current_slice["start_ts"])
        if self._current_slice["duration_sec"] >= 1.0:
            insert_interval(self._current_slice)
        self._current_slice = None

    def _open_slice(self, snapshot: dict, start_ts: float, end_ts: float) -> None:
        snapshot["start_ts"] = start_ts
        snapshot["end_ts"] = end_ts
        snapshot["duration_sec"] = max(0.0, end_ts - start_ts)
        self._current_slice = snapshot

    def _loop(self) -> None:
        last_tick = time.time()

        while self._running:
            time.sleep(1.0)
            now = time.time()
            tick_gap = now - last_tick
            last_tick = now

            settings = load_settings()
            self.cursor_monitor.set_enabled(settings.get("track_ghost_cursor", True))

            with self._lock:
                clicks, keypresses = self.cursor_monitor.flush()

                if self._paused:
                    continue

                if tick_gap > 15.0 and self._current_slice is not None:
                    self._commit_current_slice(self._current_slice["end_ts"])

                snapshot = self._build_state_snapshot(settings, now)

                if self._current_slice is None:
                    snapshot["mouse_clicks"] = clicks
                    snapshot["keypresses"] = keypresses
                    self._open_slice(snapshot, now, now)
                    continue

                prev_day = datetime.fromtimestamp(self._current_slice["start_ts"]).date()
                curr_day = datetime.fromtimestamp(now).date()
                day_changed = prev_day != curr_day
                max_chunk_reached = (now - self._current_slice["start_ts"]) >= 900.0

                if day_changed:
                    midnight_ts = datetime.combine(curr_day, datetime.min.time()).timestamp()
                    self._commit_current_slice(midnight_ts)
                    snapshot["mouse_clicks"] = clicks
                    snapshot["keypresses"] = keypresses
                    self._open_slice(snapshot, midnight_ts, now)
                elif self._is_metadata_refinement(self._current_slice, snapshot, now):
                    self._current_slice["end_ts"] = now
                    self._current_slice["duration_sec"] = now - self._current_slice["start_ts"]
                    self._current_slice["window_title"] = snapshot["window_title"]
                    self._current_slice["page_title"] = snapshot["page_title"]
                    self._current_slice["content_type"] = snapshot["content_type"]
                    self._current_slice["content_id"] = snapshot["content_id"]
                    if snapshot["content_title"] and snapshot["content_title"].lower() != "youtube":
                        self._current_slice["content_title"] = snapshot["content_title"]
                    if snapshot["content_channel"]:
                        self._current_slice["content_channel"] = snapshot["content_channel"]
                    self._current_slice["category"] = snapshot["category"]
                    self._current_slice["is_productive"] = snapshot["is_productive"]
                    self._current_slice["mouse_clicks"] += clicks
                    self._current_slice["keypresses"] += keypresses
                elif not self._is_same_activity(self._current_slice, snapshot):
                    if snapshot["is_idle"] and not self._current_slice["is_idle"]:
                        idle_offset = min(get_idle_seconds(), now - self._current_slice["start_ts"])
                        transition_ts = max(self._current_slice["start_ts"], now - idle_offset)
                    else:
                        transition_ts = now

                    self._current_slice["mouse_clicks"] += clicks
                    self._current_slice["keypresses"] += keypresses
                    self._commit_current_slice(transition_ts)
                    self._open_slice(snapshot, transition_ts, now)
                elif max_chunk_reached:
                    self._current_slice["mouse_clicks"] += clicks
                    self._current_slice["keypresses"] += keypresses
                    self._commit_current_slice(now)
                    self._open_slice(snapshot, now, now)
                else:
                    self._current_slice["end_ts"] = now
                    self._current_slice["duration_sec"] = now - self._current_slice["start_ts"]
                    self._current_slice["window_title"] = snapshot["window_title"]
                    self._current_slice["page_title"] = snapshot["page_title"]
                    if snapshot["content_title"] and snapshot["content_title"].lower() != "youtube":
                        self._current_slice["content_title"] = snapshot["content_title"]
                    if snapshot["content_channel"]:
                        self._current_slice["content_channel"] = snapshot["content_channel"]
                    self._current_slice["mouse_clicks"] += clicks
                    self._current_slice["keypresses"] += keypresses


engine = ActivityEngine()