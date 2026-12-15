import sqlite3
import threading
from datetime import datetime, timedelta
from core.config import DB_PATH

_db_lock = threading.Lock()


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    return conn


def init_db() -> None:
    with _db_lock:
        conn = get_connection()
        cur = conn.cursor()

        cur.execute("""
            CREATE TABLE IF NOT EXISTS activity_intervals (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                start_ts REAL NOT NULL,
                end_ts REAL NOT NULL,
                duration_sec REAL NOT NULL,
                app_name TEXT NOT NULL,
                window_title TEXT DEFAULT '',
                domain TEXT DEFAULT '',
                page_title TEXT DEFAULT '',
                content_type TEXT DEFAULT '',
                content_id TEXT DEFAULT '',
                content_title TEXT DEFAULT '',
                content_channel TEXT DEFAULT '',
                category TEXT NOT NULL DEFAULT 'Other',
                is_productive INTEGER NOT NULL DEFAULT 0,
                is_idle INTEGER NOT NULL DEFAULT 0,
                mouse_clicks INTEGER NOT NULL DEFAULT 0,
                keypresses INTEGER NOT NULL DEFAULT 0
            );
        """)

        cur.execute("CREATE INDEX IF NOT EXISTS idx_intervals_start ON activity_intervals(start_ts);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_intervals_category ON activity_intervals(category);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_intervals_app ON activity_intervals(app_name);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_intervals_domain ON activity_intervals(domain);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_intervals_content_id ON activity_intervals(content_id);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_intervals_channel ON activity_intervals(content_channel);")

        cur.execute("""
            CREATE TABLE IF NOT EXISTS category_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                match_type TEXT NOT NULL,
                pattern TEXT NOT NULL UNIQUE,
                category TEXT NOT NULL
            );
        """)

        conn.commit()
        conn.close()


def insert_interval(interval: dict) -> None:
    if interval["duration_sec"] < 1.0:
        return

    with _db_lock:
        conn = get_connection()
        conn.execute("""
            INSERT INTO activity_intervals (
                start_ts, end_ts, duration_sec, app_name, window_title,
                domain, page_title, content_type, content_id, content_title,
                content_channel, category, is_productive, is_idle,
                mouse_clicks, keypresses
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            interval["start_ts"],
            interval["end_ts"],
            round(interval["duration_sec"], 2),
            interval["app_name"],
            interval.get("window_title", ""),
            interval.get("domain", ""),
            interval.get("page_title", ""),
            interval.get("content_type", ""),
            interval.get("content_id", ""),
            interval.get("content_title", ""),
            interval.get("content_channel", ""),
            interval.get("category", "Other"),
            1 if interval.get("is_productive") else 0,
            1 if interval.get("is_idle") else 0,
            interval.get("mouse_clicks", 0),
            interval.get("keypresses", 0),
        ))
        conn.commit()
        conn.close()


def save_category_rule(match_type: str, pattern: str, category: str, productive_cats: list) -> int:
    match_clean = (match_type or "").strip().lower()
    pattern_clean = (pattern or "").strip().lower()
    if match_clean == "domain":
        pattern_clean = pattern_clean.removeprefix("www.")
        if pattern_clean in ("m.youtube.com", "youtu.be"):
            pattern_clean = "youtube.com"

    if not match_clean or not pattern_clean or not category:
        return 0

    is_prod = 1 if category in productive_cats else 0
    updated_rows = 0

    with _db_lock:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO category_rules (match_type, pattern, category)
            VALUES (?, ?, ?)
            ON CONFLICT(pattern) DO UPDATE SET category=excluded.category, match_type=excluded.match_type
        """, (match_clean, pattern_clean, category))

        if match_clean == "app":
            cur.execute(
                "UPDATE activity_intervals SET category=?, is_productive=? WHERE LOWER(app_name)=?",
                (category, is_prod, pattern_clean),
            )
            updated_rows = cur.rowcount
        elif match_clean == "domain":
            cur.execute(
                "UPDATE activity_intervals SET category=?, is_productive=? WHERE LOWER(domain)=?",
                (category, is_prod, pattern_clean),
            )
            updated_rows = cur.rowcount
        elif match_clean == "content_id":
            cur.execute(
                "UPDATE activity_intervals SET category=?, is_productive=? WHERE LOWER(content_id)=?",
                (category, is_prod, pattern_clean),
            )
            updated_rows = cur.rowcount
        elif match_clean == "channel":
            cur.execute(
                """
                UPDATE activity_intervals
                SET category=?, is_productive=?
                WHERE (
                    LOWER(TRIM(content_channel)) = ?
                    OR (
                        content_id != ''
                        AND content_id IN (
                            SELECT DISTINCT content_id
                            FROM activity_intervals
                            WHERE LOWER(TRIM(content_channel)) = ?
                              AND content_id != ''
                        )
                    )
                )
                AND LOWER(content_id) NOT IN (
                    SELECT pattern FROM category_rules WHERE match_type = 'content_id'
                )
                """,
                (category, is_prod, pattern_clean, pattern_clean),
            )
            updated_rows = cur.rowcount

        conn.commit()
        conn.close()

    return max(0, int(updated_rows))


def delete_category_rule(match_type: str, pattern: str) -> bool:
    match_clean = (match_type or "").strip().lower()
    pattern_clean = (pattern or "").strip().lower()
    if not pattern_clean:
        return False

    with _db_lock:
        conn = get_connection()
        cur = conn.cursor()
        if match_clean:
            cur.execute(
                "DELETE FROM category_rules WHERE match_type=? AND pattern=?",
                (match_clean, pattern_clean),
            )
        else:
            cur.execute(
                "DELETE FROM category_rules WHERE pattern=?",
                (pattern_clean,),
            )
        deleted = cur.rowcount > 0
        conn.commit()
        conn.close()

    return deleted


def get_custom_rules() -> dict:
    with _db_lock:
        conn = get_connection()
        rows = conn.execute("SELECT match_type, pattern, category FROM category_rules").fetchall()
        conn.close()
    rules = {"app": {}, "domain": {}, "content_id": {}, "channel": {}, "keyword": {}}
    for r in rows:
        rules.setdefault(r["match_type"], {})[r["pattern"]] = r["category"]
    return rules


def get_range_bounds(days_back: int = 0) -> tuple[float, float]:
    now = datetime.now()
    start_day = (now - timedelta(days=days_back)).replace(hour=0, minute=0, second=0, microsecond=0)
    if days_back == 0:
        end_day = now
    else:
        end_day = start_day + timedelta(days=1)
    return start_day.timestamp(), end_day.timestamp()


def get_analytics_summary(start_ts: float, end_ts: float) -> dict:
    conn = get_connection()
    cur = conn.cursor()

    totals_row = cur.execute(
        """
        SELECT
            COALESCE(SUM(CASE WHEN is_idle = 0 THEN duration_sec ELSE 0 END), 0) AS active_sec,
            COALESCE(SUM(CASE WHEN is_idle = 1 THEN duration_sec ELSE 0 END), 0) AS idle_sec,
            COALESCE(SUM(CASE WHEN is_idle = 0 AND is_productive = 1 THEN duration_sec ELSE 0 END), 0) AS productive_sec,
            COALESCE(SUM(CASE WHEN is_idle = 0 AND is_productive = 0 THEN duration_sec ELSE 0 END), 0) AS recreational_sec,
            COALESCE(SUM(mouse_clicks), 0) AS total_clicks,
            COALESCE(SUM(keypresses), 0) AS total_keypresses
        FROM activity_intervals
        WHERE start_ts >= ? AND start_ts < ?
        """,
        (start_ts, end_ts),
    ).fetchone()

    cat_rows = cur.execute(
        """
        SELECT
            category,
            ROUND(SUM(duration_sec), 1) AS total_sec,
            MAX(is_productive) AS is_productive
        FROM activity_intervals
        WHERE start_ts >= ? AND start_ts < ? AND is_idle = 0
        GROUP BY category
        ORDER BY total_sec DESC
        """,
        (start_ts, end_ts),
    ).fetchall()

    app_rows = cur.execute(
        """
        SELECT
            app_name,
            category,
            ROUND(SUM(duration_sec), 1) AS total_sec
        FROM activity_intervals
        WHERE start_ts >= ? AND start_ts < ? AND is_idle = 0
        GROUP BY app_name
        ORDER BY total_sec DESC
        LIMIT 10
        """,
        (start_ts, end_ts),
    ).fetchall()

    web_rows = cur.execute(
        """
        SELECT
            domain,
            category,
            ROUND(SUM(duration_sec), 1) AS total_sec
        FROM activity_intervals
        WHERE start_ts >= ? AND start_ts < ? AND is_idle = 0 AND domain != ''
        GROUP BY domain
        ORDER BY total_sec DESC
        LIMIT 10
        """,
        (start_ts, end_ts),
    ).fetchall()

    video_rows = cur.execute(
        """
        SELECT
            content_id,
            COALESCE(
                MAX(CASE WHEN content_title != '' AND LOWER(content_title) != 'youtube' THEN content_title END),
                MAX(NULLIF(content_title, '')),
                'Untitled Video'
            ) AS title,
            COALESCE(MAX(NULLIF(content_channel, '')), '') AS channel,
            CASE
                WHEN SUM(CASE WHEN content_type = 'youtube_short' THEN 1 ELSE 0 END) > 0 THEN 'youtube_short'
                ELSE 'youtube_video'
            END AS content_type,
            category,
            MAX(is_productive) AS is_productive,
            ROUND(SUM(duration_sec), 1) AS watch_sec,
            MAX(end_ts) AS last_watched
        FROM activity_intervals
        WHERE start_ts >= ? AND start_ts < ?
          AND is_idle = 0
          AND content_type IN ('youtube_video', 'youtube_short')
          AND content_id != ''
        GROUP BY content_id
        ORDER BY watch_sec DESC
        LIMIT 50
        """,
        (start_ts, end_ts),
    ).fetchall()

    channel_rows = cur.execute(
        """
        SELECT
            LOWER(TRIM(content_channel)) AS channel_key,
            MAX(TRIM(content_channel)) AS channel,
            COUNT(DISTINCT content_id) AS video_count,
            ROUND(SUM(duration_sec), 1) AS watch_sec,
            MAX(end_ts) AS last_watched
        FROM activity_intervals
        WHERE start_ts >= ? AND start_ts < ?
          AND is_idle = 0
          AND content_type IN ('youtube_video', 'youtube_short')
          AND TRIM(content_channel) != ''
        GROUP BY LOWER(TRIM(content_channel))
        ORDER BY watch_sec DESC
        LIMIT 30
        """,
        (start_ts, end_ts),
    ).fetchall()

    channel_cat_rows = cur.execute(
        """
        SELECT
            LOWER(TRIM(content_channel)) AS channel_key,
            category,
            MAX(is_productive) AS is_productive,
            SUM(duration_sec) AS cat_sec
        FROM activity_intervals
        WHERE start_ts >= ? AND start_ts < ?
          AND is_idle = 0
          AND content_type IN ('youtube_video', 'youtube_short')
          AND TRIM(content_channel) != ''
        GROUP BY LOWER(TRIM(content_channel)), category
        ORDER BY cat_sec DESC
        """,
        (start_ts, end_ts),
    ).fetchall()

    timeline_rows = cur.execute(
        """
        SELECT *
        FROM activity_intervals
        WHERE start_ts >= ? AND start_ts < ?
        ORDER BY start_ts DESC
        LIMIT 250
        """,
        (start_ts, end_ts),
    ).fetchall()

    conn.close()

    dominant_channel_cat = {}
    for row in channel_cat_rows:
        key = row["channel_key"]
        if key not in dominant_channel_cat:
            dominant_channel_cat[key] = (row["category"], int(row["is_productive"]))

    channels = []
    for row in channel_rows:
        cat, is_prod = dominant_channel_cat.get(row["channel_key"], ("Entertainment", 0))
        channels.append({
            "channel": row["channel"],
            "video_count": int(row["video_count"]),
            "category": cat,
            "is_productive": is_prod,
            "watch_sec": row["watch_sec"],
            "last_watched": row["last_watched"],
        })

    return {
        "totals": {
            "active_sec": round(totals_row["active_sec"], 1),
            "idle_sec": round(totals_row["idle_sec"], 1),
            "productive_sec": round(totals_row["productive_sec"], 1),
            "recreational_sec": round(totals_row["recreational_sec"], 1),
            "total_clicks": int(totals_row["total_clicks"]),
            "total_keypresses": int(totals_row["total_keypresses"]),
        },
        "categories": [dict(r) for r in cat_rows],
        "apps": [dict(r) for r in app_rows],
        "websites": [dict(r) for r in web_rows],
        "videos": [dict(r) for r in video_rows],
        "channels": channels,
        "timeline": [dict(r) for r in timeline_rows],
    }


def clear_all_data() -> None:
    with _db_lock:
        conn = get_connection()
        conn.execute("DELETE FROM activity_intervals;")
        conn.commit()
        conn.close()