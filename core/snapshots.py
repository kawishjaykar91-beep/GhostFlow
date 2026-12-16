from __future__ import annotations

import json
import re
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SAFE_NAME_RE = re.compile(r"^[A-Za-z0-9._-]+\.db$")


def _snapshots_dir(db_path: Path) -> Path:
    folder = db_path.parent / "snapshots"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def _resolve_snapshot(db_path: Path, filename: str) -> Path:
    if not SAFE_NAME_RE.match(filename):
        raise ValueError("Invalid snapshot filename.")
    base = _snapshots_dir(db_path).resolve()
    target = (base / filename).resolve()
    if target.parent != base:
        raise ValueError("Path traversal blocked.")
    return target


def _meta_path(snap_path: Path) -> Path:
    return snap_path.with_suffix(".meta.json")


def _slugify_note(note: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", note.strip().lower()).strip("-")
    return cleaned[:24]


def _check_integrity(db_file: Path) -> None:
    with closing(sqlite3.connect(db_file, timeout=15.0)) as conn:
        result = conn.execute("PRAGMA quick_check").fetchall()
        if result != [("ok",)]:
            raise RuntimeError(f"Snapshot integrity check failed: {result}")


def create_snapshot(
    db_path: Path,
    settings_path: Path | None = None,
    note: str = "",
    prefix: str = "snapshot",
    is_pre_restore: bool = False,
) -> dict[str, Any]:
    if not db_path.exists():
        raise FileNotFoundError(f"Database not found at {db_path}")

    folder = _snapshots_dir(db_path)
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d-%H-%M-%S")
    slug = _slugify_note(note)
    stem = f"{prefix}-{stamp}" + (f"-{slug}" if slug else "")
    dest_path = folder / f"{stem}.db"

    counter = 1
    while dest_path.exists():
        dest_path = folder / f"{stem}-{counter}.db"
        counter += 1

    try:
        with closing(sqlite3.connect(db_path, timeout=15.0)) as src_conn:
            with closing(sqlite3.connect(dest_path, timeout=15.0)) as dst_conn:
                src_conn.backup(dst_conn, pages=100)
        _check_integrity(dest_path)
    except Exception:
        if dest_path.exists():
            dest_path.unlink(missing_ok=True)
        raise

    settings_data = None
    if settings_path and settings_path.exists():
        try:
            settings_data = json.loads(settings_path.read_text(encoding="utf-8"))
        except Exception:
            settings_data = None

    created_at = datetime.now(timezone.utc).isoformat()
    meta = {
        "filename": dest_path.name,
        "created_at": created_at,
        "note": note.strip(),
        "is_pre_restore": is_pre_restore,
        "has_settings": settings_data is not None,
        "settings": settings_data,
    }
    _meta_path(dest_path).write_text(json.dumps(meta, indent=2), encoding="utf-8")

    return {
        "filename": dest_path.name,
        "created_at": created_at,
        "size_bytes": dest_path.stat().st_size,
        "note": meta["note"],
        "is_pre_restore": is_pre_restore,
        "has_settings": meta["has_settings"],
    }


def list_snapshots(db_path: Path) -> list[dict[str, Any]]:
    folder = _snapshots_dir(db_path)
    items: list[dict[str, Any]] = []

    for snap in folder.glob("*.db"):
        stat = snap.stat()
        meta_file = _meta_path(snap)
        meta: dict[str, Any] = {}
        if meta_file.exists():
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
            except Exception:
                meta = {}

        created_at = meta.get(
            "created_at",
            datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
        )
        items.append(
            {
                "filename": snap.name,
                "created_at": created_at,
                "size_bytes": stat.st_size,
                "note": meta.get("note", ""),
                "is_pre_restore": bool(
                    meta.get("is_pre_restore", snap.name.startswith("pre-restore-"))
                ),
                "has_settings": bool(meta.get("has_settings", False)),
            }
        )

    items.sort(key=lambda x: x["created_at"], reverse=True)
    return items


def restore_snapshot(
    db_path: Path,
    filename: str,
    settings_path: Path | None = None,
    restore_settings: bool = True,
) -> dict[str, Any]:
    snap_path = _resolve_snapshot(db_path, filename)
    if not snap_path.exists():
        raise FileNotFoundError(f"Snapshot '{filename}' not found.")

    _check_integrity(snap_path)

    safety_backup = create_snapshot(
        db_path=db_path,
        settings_path=settings_path,
        note=f"auto before restoring {filename}",
        prefix="pre-restore",
        is_pre_restore=True,
    )

    with closing(sqlite3.connect(snap_path, timeout=15.0)) as snap_conn:
        with closing(sqlite3.connect(db_path, timeout=15.0)) as live_conn:
            snap_conn.backup(live_conn, pages=100)

    settings_restored = False
    if restore_settings and settings_path:
        meta_file = _meta_path(snap_path)
        if meta_file.exists():
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
                if meta.get("settings") is not None:
                    settings_path.write_text(
                        json.dumps(meta["settings"], indent=2), encoding="utf-8"
                    )
                    settings_restored = True
            except Exception:
                settings_restored = False

    return {
        "restored": filename,
        "safety_backup": safety_backup["filename"],
        "settings_restored": settings_restored,
    }


def delete_snapshot(db_path: Path, filename: str) -> dict[str, str]:
    snap_path = _resolve_snapshot(db_path, filename)
    if not snap_path.exists():
        raise FileNotFoundError(f"Snapshot '{filename}' not found.")

    snap_path.unlink()
    meta_file = _meta_path(snap_path)
    if meta_file.exists():
        meta_file.unlink(missing_ok=True)

    return {"deleted": filename}