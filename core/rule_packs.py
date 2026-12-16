from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from core.classifier import DEFAULT_PRODUCTIVE_CATEGORIES
from core.config import load_settings, save_settings
from core.database import (
    delete_category_rule,
    get_connection,
    get_custom_rules,
    save_category_rule,
)

ALLOWED_RULE_TYPES = {"app", "domain", "content_id", "channel"}
PRIORITY_ORDER = ("content_id", "channel", "domain", "app")
RULE_PACK_SCHEMA = "ghostflow.rule_pack.v1"


def normalize_pattern(match_type: str, pattern: str) -> str:
    mtype = (match_type or "").strip().lower()
    pat = (pattern or "").strip().lower()
    if mtype == "domain":
        pat = pat.removeprefix("http://").removeprefix("https://").split("/")[0]
        pat = pat.removeprefix("www.")
        if pat in ("m.youtube.com", "youtu.be"):
            pat = "youtube.com"
    return pat


def _resolve_category_case(category: str, available_categories: list[str] | None) -> str:
    clean = (category or "").strip()
    if not clean or not available_categories:
        return clean
    lookup = {c.lower(): c for c in available_categories}
    return lookup.get(clean.lower(), clean)


def build_rule_pack(
    name: str = "GhostFlow Rule Pack",
    description: str = "",
    include_productive_categories: bool = True,
) -> dict[str, Any]:
    rules_map = get_custom_rules()
    items: list[dict[str, str]] = []

    for mtype in ("app", "domain", "channel", "content_id"):
        mapping = rules_map.get(mtype, {})
        if not isinstance(mapping, dict):
            continue
        for pat in sorted(mapping.keys()):
            items.append({
                "match_type": mtype,
                "pattern": pat,
                "category": mapping[pat],
            })

    pack: dict[str, Any] = {
        "schema": RULE_PACK_SCHEMA,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "name": (name or "GhostFlow Rule Pack").strip(),
        "description": (description or "").strip(),
        "rule_count": len(items),
        "rules": items,
    }

    if include_productive_categories:
        settings = load_settings()
        pack["productive_categories"] = list(
            settings.get("productive_categories", DEFAULT_PRODUCTIVE_CATEGORIES)
        )

    return pack


def parse_rule_pack(
    raw_data: Any,
    available_categories: list[str] | None = None,
) -> dict[str, Any]:
    if not isinstance(raw_data, dict):
        raise ValueError("Rule pack must be a JSON object.")

    raw_rules = raw_data.get("rules")
    extracted: list[tuple[str, str, str]] = []
    invalid: list[dict[str, Any]] = []

    if isinstance(raw_rules, list):
        for idx, entry in enumerate(raw_rules):
            if not isinstance(entry, dict):
                invalid.append({"index": idx, "reason": "Rule entry must be an object."})
                continue
            extracted.append((
                str(entry.get("match_type", "")),
                str(entry.get("pattern", "")),
                str(entry.get("category", "")),
            ))
    elif isinstance(raw_rules, dict):
        for mtype, mapping in raw_rules.items():
            if not isinstance(mapping, dict):
                continue
            for pat, cat in mapping.items():
                extracted.append((str(mtype), str(pat), str(cat)))
    else:
        raise ValueError("Missing or invalid 'rules' field in rule pack.")

    deduped: dict[str, dict[str, str]] = {}
    for idx, (raw_type, raw_pat, raw_cat) in enumerate(extracted):
        mtype = raw_type.strip().lower()
        pat = normalize_pattern(mtype, raw_pat)
        cat = _resolve_category_case(raw_cat, available_categories)

        if mtype not in ALLOWED_RULE_TYPES:
            invalid.append({
                "index": idx,
                "match_type": raw_type,
                "pattern": raw_pat,
                "category": raw_cat,
                "reason": f"Unsupported match_type '{raw_type}'.",
            })
            continue
        if not pat or not cat:
            invalid.append({
                "index": idx,
                "match_type": mtype,
                "pattern": raw_pat,
                "category": raw_cat,
                "reason": "Pattern and category are required.",
            })
            continue
        if mtype == "channel" and pat == "unknown channel":
            invalid.append({
                "index": idx,
                "match_type": mtype,
                "pattern": raw_pat,
                "category": raw_cat,
                "reason": "Cannot import rule for Unknown Channel.",
            })
            continue

        deduped[pat] = {
            "match_type": mtype,
            "pattern": pat,
            "category": cat,
        }

    raw_prod = raw_data.get("productive_categories")
    prod_cats: list[str] | None = None
    if isinstance(raw_prod, list):
        cleaned = list(
            dict.fromkeys(
                _resolve_category_case(str(c), available_categories)
                for c in raw_prod
                if str(c).strip()
            )
        )
        if cleaned:
            prod_cats = cleaned

    return {
        "name": str(raw_data.get("name") or "Imported Rule Pack").strip(),
        "description": str(raw_data.get("description") or "").strip(),
        "rules": list(deduped.values()),
        "invalid": invalid,
        "productive_categories": prod_cats,
    }


def _existing_rules_by_pattern() -> dict[str, dict[str, str]]:
    existing_map = get_custom_rules()
    by_pattern: dict[str, dict[str, str]] = {}
    for mtype, mapping in existing_map.items():
        if not isinstance(mapping, dict) or mtype not in ALLOWED_RULE_TYPES:
            continue
        for pat, cat in mapping.items():
            by_pattern[pat.strip().lower()] = {
                "match_type": mtype,
                "pattern": pat.strip().lower(),
                "category": cat,
            }
    return by_pattern


def preview_rule_pack_import(
    raw_data: Any,
    available_categories: list[str] | None = None,
) -> dict[str, Any]:
    parsed = parse_rule_pack(raw_data, available_categories=available_categories)
    existing = _existing_rules_by_pattern()

    new_items: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []
    unchanged: list[dict[str, Any]] = []

    for rule in parsed["rules"]:
        pat = rule["pattern"]
        cur = existing.get(pat)
        if not cur:
            new_items.append(rule)
        elif cur["category"] == rule["category"] and cur["match_type"] == rule["match_type"]:
            unchanged.append(rule)
        else:
            conflicts.append({
                "pattern": pat,
                "existing_match_type": cur["match_type"],
                "existing_category": cur["category"],
                "incoming_match_type": rule["match_type"],
                "incoming_category": rule["category"],
                "type_changed": cur["match_type"] != rule["match_type"],
            })

    settings = load_settings()
    current_prod = list(settings.get("productive_categories", DEFAULT_PRODUCTIVE_CATEGORIES))
    incoming_prod = parsed["productive_categories"]

    prod_diff = None
    if incoming_prod is not None:
        cur_set = set(current_prod)
        inc_set = set(incoming_prod)
        added = [c for c in incoming_prod if c not in cur_set]
        removed = [c for c in current_prod if c not in inc_set]
        prod_diff = {
            "incoming": incoming_prod,
            "added": added,
            "removed": removed,
            "has_changes": bool(added or removed),
        }

    return {
        "name": parsed["name"],
        "description": parsed["description"],
        "new": new_items,
        "conflicts": conflicts,
        "unchanged": unchanged,
        "invalid": parsed["invalid"],
        "productive_categories": prod_diff,
        "summary": {
            "total_in_pack": len(parsed["rules"]),
            "new_count": len(new_items),
            "conflict_count": len(conflicts),
            "unchanged_count": len(unchanged),
            "invalid_count": len(parsed["invalid"]),
        },
    }


def apply_rule_pack_import(
    raw_data: Any,
    strategy: str = "overwrite",
    import_productive_categories: bool = False,
    available_categories: list[str] | None = None,
) -> dict[str, Any]:
    if strategy not in ("overwrite", "skip_conflicts", "replace_all"):
        raise ValueError("strategy must be 'overwrite', 'skip_conflicts', or 'replace_all'.")

    preview = preview_rule_pack_import(raw_data, available_categories=available_categories)
    parsed = parse_rule_pack(raw_data, available_categories=available_categories)

    if strategy == "replace_all" and not parsed["rules"]:
        raise ValueError("Cannot replace all rules with an empty rule pack.")

    settings = load_settings()
    productive_cats = list(settings.get("productive_categories", DEFAULT_PRODUCTIVE_CATEGORIES))
    prod_updated = False
    recalculated_rows = 0

    if import_productive_categories and parsed["productive_categories"]:
        productive_cats = parsed["productive_categories"]
        settings["productive_categories"] = productive_cats
        save_settings(settings)
        prod_updated = True

        conn = get_connection()
        placeholders = ",".join(["?"] * len(productive_cats))
        cur = conn.execute(
            f"""
            UPDATE activity_intervals
            SET is_productive = CASE WHEN category IN ({placeholders}) THEN 1 ELSE 0 END
            WHERE is_idle = 0
            """,
            tuple(productive_cats),
        )
        recalculated_rows = max(0, int(cur.rowcount or 0))
        conn.commit()
        conn.close()

    if strategy == "replace_all":
        existing = _existing_rules_by_pattern()
        for cur in existing.values():
            delete_category_rule(cur["match_type"], cur["pattern"])
        to_apply = parsed["rules"]
        skipped_count = 0
    elif strategy == "skip_conflicts":
        to_apply = preview["new"]
        skipped_count = len(preview["conflicts"]) + len(preview["unchanged"])
    else:
        conflict_rules = [
            {
                "match_type": c["incoming_match_type"],
                "pattern": c["pattern"],
                "category": c["incoming_category"],
            }
            for c in preview["conflicts"]
        ]
        to_apply = preview["new"] + conflict_rules
        skipped_count = len(preview["unchanged"])

    total_updated_rows = 0
    for rule in to_apply:
        total_updated_rows += save_category_rule(
            rule["match_type"],
            rule["pattern"],
            rule["category"],
            productive_cats,
        )

    return {
        "strategy": strategy,
        "applied_count": len(to_apply),
        "skipped_count": skipped_count,
        "invalid_count": len(parsed["invalid"]),
        "updated_rows": total_updated_rows,
        "productive_categories_updated": prod_updated,
        "recalculated_rows": recalculated_rows,
        "applied_rules": to_apply,
        "productive_categories": productive_cats,
    }


def audit_category_rules() -> dict[str, Any]:
    rules_map = get_custom_rules()
    normalized_maps: dict[str, dict[str, str]] = {
        mtype: {} for mtype in PRIORITY_ORDER
    }
    stats: dict[str, dict[str, Any]] = {}

    for mtype in PRIORITY_ORDER:
        mapping = rules_map.get(mtype, {})
        if not isinstance(mapping, dict):
            continue
        for pat, cat in mapping.items():
            pat_clean = normalize_pattern(mtype, pat)
            if not pat_clean:
                continue
            normalized_maps[mtype][pat_clean] = cat
            key = f"{mtype}:{pat_clean}"
            stats[key] = {
                "match_type": mtype,
                "pattern": pat_clean,
                "category": cat,
                "hit_count": 0,
                "total_sec": 0.0,
                "last_hit_ts": 0.0,
                "shadowed_count": 0,
                "shadowed_sec": 0.0,
                "shadowed_by": set(),
                "same_as_fallback_hits": 0,
                "fallback_sources": set(),
            }

    conn = get_connection()
    rows = conn.execute(
        """
        SELECT app_name, domain, content_id, content_channel, duration_sec, end_ts
        FROM activity_intervals
        WHERE is_idle = 0
        """
    ).fetchall()
    conn.close()

    video_channel_map: dict[str, str] = {}
    for r in rows:
        cid = (r["content_id"] or "").strip().lower()
        ch = (r["content_channel"] or "").strip().lower()
        if cid and ch and cid not in video_channel_map:
            video_channel_map[cid] = ch

    total_intervals = 0
    total_sec = 0.0
    covered_intervals = 0
    covered_sec = 0.0

    for r in rows:
        dur = float(r["duration_sec"] or 0.0)
        end_ts = float(r["end_ts"] or 0.0)
        total_intervals += 1
        total_sec += dur

        cid = (r["content_id"] or "").strip().lower()
        ch = (r["content_channel"] or "").strip().lower() or video_channel_map.get(cid, "")
        dom = normalize_pattern("domain", r["domain"] or "")
        app = (r["app_name"] or "").strip().lower()

        candidates = (
            ("content_id", cid),
            ("channel", ch),
            ("domain", dom),
            ("app", app),
        )

        matched: list[tuple[str, str, str]] = []
        for mtype, val in candidates:
            if val and val in normalized_maps[mtype]:
                matched.append((mtype, val, normalized_maps[mtype][val]))

        if not matched:
            continue

        covered_intervals += 1
        covered_sec += dur

        win_type, win_pat, win_cat = matched[0]
        win_key = f"{win_type}:{win_pat}"
        win_stat = stats[win_key]
        win_stat["hit_count"] += 1
        win_stat["total_sec"] += dur
        if end_ts > win_stat["last_hit_ts"]:
            win_stat["last_hit_ts"] = end_ts

        if len(matched) > 1:
            fb_type, fb_pat, fb_cat = matched[1]
            if fb_cat == win_cat:
                win_stat["same_as_fallback_hits"] += 1
                win_stat["fallback_sources"].add(f"{fb_type}:{fb_pat}")

            for lose_type, lose_pat, _ in matched[1:]:
                lose_key = f"{lose_type}:{lose_pat}"
                lose_stat = stats[lose_key]
                lose_stat["shadowed_count"] += 1
                lose_stat["shadowed_sec"] += dur
                lose_stat["shadowed_by"].add(win_key)

    by_key: dict[str, dict[str, Any]] = {}
    items: list[dict[str, Any]] = []
    active_rules = 0
    unused_rules = 0
    shadowed_rules = 0
    redundant_rules = 0

    for key, st in stats.items():
        hits = st["hit_count"]
        shad = st["shadowed_count"]
        is_redundant = hits > 0 and st["same_as_fallback_hits"] == hits
        shadowed_by = sorted(st["shadowed_by"])
        fallback_sources = sorted(st["fallback_sources"])

        if hits > 0:
            active_rules += 1
            status = "redundant" if is_redundant else ("overlapped" if shad > 0 else "active")
        elif shad > 0:
            status = "shadowed"
        else:
            unused_rules += 1
            status = "unused"

        if shad > 0:
            shadowed_rules += 1
        if is_redundant:
            redundant_rules += 1

        entry = {
            "key": key,
            "match_type": st["match_type"],
            "pattern": st["pattern"],
            "category": st["category"],
            "hit_count": hits,
            "total_sec": round(st["total_sec"], 1),
            "last_hit_ts": st["last_hit_ts"],
            "shadowed_count": shad,
            "shadowed_sec": round(st["shadowed_sec"], 1),
            "shadowed_by": shadowed_by,
            "is_redundant": is_redundant,
            "redundant_with": fallback_sources if is_redundant else [],
            "status": status,
        }
        by_key[key] = entry
        items.append(entry)

    items.sort(key=lambda x: (-x["hit_count"], -x["total_sec"], x["pattern"]))
    coverage_pct = round((covered_sec / total_sec) * 100.0, 1) if total_sec > 0 else 0.0

    return {
        "summary": {
            "total_rules": len(items),
            "active_rules": active_rules,
            "unused_rules": unused_rules,
            "shadowed_rules": shadowed_rules,
            "redundant_rules": redundant_rules,
            "covered_intervals": covered_intervals,
            "total_intervals": total_intervals,
            "covered_sec": round(covered_sec, 1),
            "total_sec": round(total_sec, 1),
            "coverage_pct": coverage_pct,
        },
        "by_key": by_key,
        "items": items,
    }