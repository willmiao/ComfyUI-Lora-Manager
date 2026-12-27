"""Pure aggregation helpers for the Studio Console Statistics dashboard.

Business logic lives here (scanner caches and usage/download records are passed
in) so handlers stay thin and tests do not need live scanner singletons.

Data-source rules (verified against backend code):
- Usage runs and daily ``history`` come from ``UsageStats`` (per sha256).
- Per-file acquisition timestamps come from ``downloaded_version_files`` which
  scanner bulk syncs never write — unlike ``downloaded_model_versions.source``,
  which scans overwrite with ``'scan'``.
- ``download_history`` is the mutable terminal task-queue log (extension queue
  downloads); retries/clears/deduplication remove rows, so task-log figures are
  labeled as retained queue history and never mixed into file-acquisition sums.
"""

from __future__ import annotations

import json
import os
import time
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any, Callable, Iterable

from ..utils.civitai_utils import build_civitai_model_page_url

MODEL_TYPES = ("lora", "checkpoint", "embedding")
USAGE_CATEGORY = {"lora": "loras", "checkpoint": "checkpoints", "embedding": "embeddings"}
PreviewResolver = Callable[[str], str]


def clamp_days(value: Any, default: int = 30) -> int:
    try:
        days = int(value)
    except (TypeError, ValueError):
        days = default
    return max(1, min(days, 365))


def normalize_model_scope(value: Any) -> str:
    text = str(value or "all").strip().lower()
    return text if text in ("all",) + MODEL_TYPES else "all"


def classify_error_kind(error: Any) -> str:
    """Map a raw download error string onto a short, user-safe reason code."""
    text = str(error or "").strip().lower()
    if not text:
        return "unknown"
    if "rate limit" in text or "429" in text or "too many requests" in text:
        return "rate_limited"
    if "payment" in text or "purchase" in text or "purchased" in text or "unlock" in text:
        return "payment_required"
    if "early access" in text or "early_access" in text:
        return "early_access"
    if (
        "unauthorized" in text
        or "forbidden" in text
        or "401" in text
        or "403" in text
        or "api key" in text
        or "auth" in text
    ):
        return "auth"
    if (
        "timeout" in text
        or "timed out" in text
        or "network" in text
        or "connection" in text
        or "ssl" in text
        or "502" in text
        or "503" in text
        or "504" in text
        or "reset" in text
    ):
        return "network"
    return "other"


def _to_int(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _norm_path(path: Any) -> str:
    return str(path or "").replace("\\", "/")


def _norm_tags(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for entry in raw:
        label = ""
        if isinstance(entry, str):
            label = entry.strip()
        elif isinstance(entry, dict) and isinstance(entry.get("name"), str):
            label = entry["name"].strip()
        if label and label.lower() not in seen:
            seen.add(label.lower())
            out.append(label)
    return out


def _local_date_str(ts: float) -> str:
    return datetime.fromtimestamp(float(ts)).strftime("%Y-%m-%d")


def _date_window(now_ts: float, days: int) -> tuple[list[str], list[str]]:
    today = datetime.fromtimestamp(now_ts).replace(hour=0, minute=0, second=0, microsecond=0)
    current = [
        (today - timedelta(days=days - 1 - i)).strftime("%Y-%m-%d") for i in range(days)
    ]
    previous = [
        (today - timedelta(days=2 * days - 1 - i)).strftime("%Y-%m-%d")
        for i in range(days)
    ]
    return current, previous


def window_start_timestamp(now_ts: float, days: int) -> float:
    """Local-midnight timestamp of the first calendar day in the window."""
    days = clamp_days(days)
    dates, _ = _date_window(now_ts, days)
    return datetime.strptime(dates[0], "%Y-%m-%d").timestamp()


def collect_models(
    items_by_type: dict[str, Iterable[dict[str, Any]]],
    usage_data: dict[str, Any],
    preview_resolver: PreviewResolver | None = None,
) -> list[dict[str, Any]]:
    """Normalize cached model entries across lora/checkpoint/embedding.

    Superseded flag: an older local CivitAI version with zero runs, where another
    newer local version of the same model already has runs.
    """
    resolve = preview_resolver or (lambda p: p)
    usage_by_type: dict[str, dict[str, dict]] = {}
    for mtype in MODEL_TYPES:
        raw_map = usage_data.get(USAGE_CATEGORY[mtype], {}) or {}
        usage_by_type[mtype] = {
            str(k).lower(): v for k, v in raw_map.items() if isinstance(v, dict)
        }

    records: list[dict[str, Any]] = []
    for mtype in MODEL_TYPES:
        umap = usage_by_type[mtype]
        for item in items_by_type.get(mtype, []) or []:
            if not isinstance(item, dict):
                continue
            sha = str(item.get("sha256") or "").lower()
            u = umap.get(sha, {})
            raw_hist = u.get("history") if isinstance(u, dict) else {}
            hist = {
                str(d): int(c)
                for d, c in (raw_hist or {}).items()
                if isinstance(c, (int, float)) and c > 0
            }
            runs = int(u.get("total", 0) or 0) if isinstance(u, dict) else 0
            civ = item.get("civitai") if isinstance(item.get("civitai"), dict) else {}
            version_id = _to_int(civ.get("id"))
            model_id = _to_int(civ.get("modelId"))
            file_ids: set[int] = set()
            for f in civ.get("files") or []:
                if isinstance(f, dict):
                    fid = _to_int(f.get("id"))
                    if fid is not None:
                        file_ids.add(fid)

            file_path = _norm_path(item.get("file_path"))
            file_name = str(item.get("file_name") or "").strip()
            if not file_name and file_path:
                file_name = os.path.splitext(os.path.basename(file_path))[0]
            name = str(item.get("model_name") or "").strip() or file_name or "Unknown"
            version_name = str(civ.get("name") or item.get("version_name") or "").strip()
            base_model = str(item.get("base_model") or "").strip() or "Unknown"
            preview_raw = str(item.get("preview_url") or "")
            try:
                nsfw_level = int(item.get("preview_nsfw_level") or 0)
            except (TypeError, ValueError):
                nsfw_level = 0
            try:
                size = max(0, int(item.get("size") or 0))
            except (TypeError, ValueError):
                size = 0
            try:
                modified = float(item.get("modified") or 0.0)
            except (TypeError, ValueError):
                modified = 0.0

            records.append(
                {
                    "file_path": file_path,
                    "sha256": sha,
                    "model_type": mtype,
                    "name": name,
                    "file_name": file_name,
                    "version_name": version_name,
                    "size": size,
                    "base_model": base_model,
                    "tags": _norm_tags(item.get("tags")),
                    "folder": _norm_path(item.get("folder"))
                    or file_path.rsplit("/", 1)[0],
                    "preview_url": resolve(preview_raw) if preview_raw else "",
                    "preview_nsfw_level": nsfw_level,
                    "version_id": version_id,
                    "model_id": model_id,
                    "modified": modified,
                    "runs": runs,
                    "active_days": len(hist),
                    "last_used": max(hist) if hist else None,
                    "_history": hist,
                    "_file_ids": file_ids,
                    "superseded": False,
                    "versions_count": 1,
                }
            )

    groups: dict[tuple[str, int], list[dict[str, Any]]] = defaultdict(list)
    for rec in records:
        if rec["model_id"] is not None and rec["version_id"] is not None:
            groups[(rec["model_type"], rec["model_id"])].append(rec)

    for group in groups.values():
        distinct_vids = {r["version_id"] for r in group}
        if len(distinct_vids) < 2:
            continue
        for r in group:
            r["versions_count"] = len(distinct_vids)
        max_vid = max(distinct_vids)
        runs_by_vid: dict[int, int] = defaultdict(int)
        for r in group:
            runs_by_vid[r["version_id"]] = max(
                runs_by_vid[r["version_id"]], int(r["runs"])
            )
        for r in group:
            vid = r["version_id"]
            if vid >= max_vid or r["runs"] > 0:
                continue
            if any(runs_by_vid[v] > 0 for v in distinct_vids if v > vid):
                r["superseded"] = True

    return records


def public_model(rec: dict[str, Any]) -> dict[str, Any]:
    return {
        k: v for k, v in rec.items() if not k.startswith("_")
    }


def build_dashboard(
    records: list[dict[str, Any]],
    usage_data: dict[str, Any],
    *,
    days: int = 30,
    model_type: str = "all",
    roots: list[str] | None = None,
    now_ts: float | None = None,
) -> dict[str, Any]:
    days = clamp_days(days)
    now_ts = time.time() if now_ts is None else float(now_ts)
    scope = normalize_model_scope(model_type)
    scope_types = MODEL_TYPES if scope == "all" else (scope,)
    scoped = [r for r in records if r["model_type"] in scope_types]

    dates, prev_dates = _date_window(now_ts, days)
    timeline: list[dict[str, Any]] = []
    prev_map = dict(zip(dates, prev_dates))
    for d in dates:
        entry: dict[str, Any] = {"date": d, "previous": 0}
        for mtype in MODEL_TYPES:
            cat = USAGE_CATEGORY[mtype]
            umap = usage_data.get(cat, {}) or {}
            val = 0
            if mtype in scope_types:
                for info in umap.values():
                    if not isinstance(info, dict):
                        continue
                    hist = info.get("history") or {}
                    v = hist.get(d, 0)
                    pv = hist.get(prev_map[d], 0)
                    if isinstance(v, (int, float)):
                        val += int(v)
            entry[mtype] = val
        current_total = sum(entry[m] for m in scope_types)
        prev_total = 0
        for mtype in scope_types:
            umap = usage_data.get(USAGE_CATEGORY[mtype], {}) or {}
            for info in umap.values():
                if isinstance(info, dict) and isinstance(info.get("history"), dict):
                    pv = info["history"].get(prev_map[d], 0)
                    if isinstance(pv, (int, float)):
                        prev_total += int(pv)
        entry["current"] = current_total
        entry["previous"] = prev_total
        timeline.append(entry)

    period_runs = sum(p["current"] for p in timeline)
    prev_period_runs = sum(p["previous"] for p in timeline)

    def type_count(t: str) -> int:
        return sum(1 for r in records if r["model_type"] == t) if scope == "all" else (sum(1 for r in scoped if r["model_type"] == t) if t == scope else 0)

    def type_size(t: str) -> int:
        if scope != "all":
            return sum(r["size"] for r in scoped) if t == scope else 0
        return sum(r["size"] for r in records if r["model_type"] == t)

    total_size = sum(r["size"] for r in scoped)
    if scope == "all":
        total_gen = int(usage_data.get("total_executions") or 0)
        if not total_gen:
            total_gen = sum(
                int(v.get("total", 0) or 0)
                for t in MODEL_TYPES
                for v in (usage_data.get(USAGE_CATEGORY[t], {}) or {}).values()
                if isinstance(v, dict)
            )
    else:
        total_gen = sum(
            int(v.get("total", 0) or 0)
            for v in (usage_data.get(USAGE_CATEGORY[scope], {}) or {}).values()
            if isinstance(v, dict)
        )

    never_used = [r for r in scoped if r["runs"] == 0]
    superseded = [r for r in scoped if r["superseded"]]

    dist = {"0": 0, "1-4": 0, "5-19": 0, "20-99": 0, "100+": 0}
    for r in scoped:
        runs = r["runs"]
        if runs == 0:
            dist["0"] += 1
        elif runs < 5:
            dist["1-4"] += 1
        elif runs < 20:
            dist["5-19"] += 1
        elif runs < 100:
            dist["20-99"] += 1
        else:
            dist["100+"] += 1

    base_map: dict[str, dict[str, Any]] = {}
    for r in scoped:
        b = base_map.setdefault(
            r["base_model"], {"base_model": r["base_model"], "models": 0, "size": 0, "runs": 0}
        )
        b["models"] += 1
        b["size"] += r["size"]
        b["runs"] += r["runs"]
    base_models = sorted(
        base_map.values(), key=lambda x: (-x["runs"], -x["models"], x["base_model"].lower())
    )

    tag_map: dict[str, dict[str, Any]] = {}
    for r in scoped:
        for tag in r["tags"]:
            key = tag.lower()
            t = tag_map.get(key)
            if t is None:
                t = tag_map[key] = {"tag": tag, "runs": 0, "models": 0}
            t["runs"] += r["runs"]
            t["models"] += 1
    tags_by_runs = sorted(
        tag_map.values(), key=lambda x: (-x["runs"], -x["models"], x["tag"].lower())
    )[:24]

    quiet_cutoff = (
        datetime.fromtimestamp(now_ts).replace(hour=0, minute=0, second=0, microsecond=0)
        - timedelta(days=60)
    ).strftime("%Y-%m-%d")
    quiet = [
        r for r in scoped if r["runs"] > 0 and not any(d >= quiet_cutoff for d in r["_history"])
    ]
    quiet.sort(key=lambda r: (-r["runs"], r["last_used"] or "", r["name"].lower()))
    consistent = sorted(
        scoped, key=lambda r: (-r["active_days"], -r["runs"], r["name"].lower())
    )

    norm_roots = [_norm_path(rt).rstrip("/") for rt in (roots or []) if rt]
    norm_roots = [rt for rt in norm_roots if rt]
    norm_roots.sort(key=len, reverse=True)

    def match_root(file_path: str) -> str:
        for rt in norm_roots:
            if file_path == rt or file_path.startswith(rt + "/"):
                return rt
        return ""

    root_acc: dict[str, dict[str, Any]] = {}
    folder_acc: dict[str, dict[str, Any]] = {}
    for r in scoped:
        fp = r["file_path"]
        root_hit = match_root(fp)
        bucket_root = root_acc.setdefault(root_hit, {"root": root_hit, "size": 0, "models": 0})
        bucket_root["size"] += r["size"]
        bucket_root["models"] += 1

        parent = fp.rsplit("/", 1)[0] if "/" in fp else r["folder"]
        fb = folder_acc.setdefault(parent, {"folder": parent, "size": 0, "models": 0})
        fb["size"] += r["size"]
        fb["models"] += 1

    by_root = sorted(root_acc.values(), key=lambda x: -x["size"])
    top_folders_raw = sorted(folder_acc.values(), key=lambda x: -x["size"])[:8]
    top_folders = []
    for item in top_folders_raw:
        parts = [p for p in item["folder"].split("/") if p]
        label = " / ".join(parts[-2:]) if len(parts) >= 2 else (parts[0] if parts else item["folder"])
        top_folders.append({**item, "label": label})

    return {
        "days": days,
        "type": scope,
        "summary": {
            "total_models": len(scoped),
            "lora_count": type_count("lora"),
            "checkpoint_count": type_count("checkpoint"),
            "embedding_count": type_count("embedding"),
            "total_size": total_size,
            "lora_size": type_size("lora"),
            "checkpoint_size": type_size("checkpoint"),
            "embedding_size": type_size("embedding"),
            "total_generations": total_gen,
            "period_runs": period_runs,
            "prev_period_runs": prev_period_runs,
            "never_used_count": len(never_used),
            "never_used_bytes": sum(r["size"] for r in never_used),
            "superseded_count": len(superseded),
            "superseded_bytes": sum(r["size"] for r in superseded),
        },
        "usage_timeline": timeline,
        "run_count_distribution": [{"bucket": k, "count": v} for k, v in dist.items()],
        "base_models": base_models,
        "tags_by_runs": tags_by_runs,
        "quiet_models": [public_model(r) for r in quiet[:8]],
        "consistent_models": [public_model(r) for r in consistent[:8]],
        "storage": {
            "by_root": by_root,
            "top_folders": top_folders,
            "by_base_model": sorted(base_map.values(), key=lambda x: -x["size"]),
        },
    }


def build_models_page(
    records: list[dict[str, Any]],
    *,
    model_type: str = "all",
    filter_mode: str = "all",
    query: str = "",
    sort: str = "",
    root: str = "",
    limit: int = 20,
    offset: int = 0,
) -> dict[str, Any]:
    scope = normalize_model_scope(model_type)
    scoped = [r for r in records if scope == "all" or r["model_type"] == scope]
    root_norm = _norm_path(root).rstrip("/")

    mode = filter_mode if filter_mode in ("all", "never_used", "superseded", "largest") else "all"
    filtered = []
    q = (query or "").strip().lower()
    for r in scoped:
        if root_norm and not (r["file_path"] == root_norm or r["file_path"].startswith(root_norm + "/")):
            continue
        if mode == "never_used" and r["runs"] != 0:
            continue
        if mode == "superseded" and not r["superseded"]:
            continue
        if q:
            hay = " ".join(
                [r["name"], r["file_name"], r["version_name"], r["base_model"], " ".join(r["tags"])]
            ).lower()
            if q not in hay:
                continue
        filtered.append(r)

    sort_key = sort or ("runs" if mode == "all" else "size")
    if sort_key == "active_days":
        filtered.sort(key=lambda r: (-r["active_days"], -r["runs"], r["name"].lower()))
    elif sort_key == "recent":
        filtered.sort(key=lambda r: (-r["modified"], r["name"].lower()))
    elif sort_key == "size":
        filtered.sort(key=lambda r: (-r["size"], -r["runs"], r["name"].lower()))
    else:
        filtered.sort(key=lambda r: (-r["runs"], -r["active_days"], r["name"].lower()))

    limit = max(1, min(int(limit or 20), 2000))
    offset = max(0, int(offset or 0))
    page = filtered[offset : offset + limit]
    total_bytes = sum(r["size"] for r in filtered)
    return {
        "items": [public_model(r) for r in page],
        "total": len(filtered),
        "bytes": total_bytes,
        "limit": limit,
        "offset": offset,
        "filter": mode,
    }


def _stem(filename: Any) -> str:
    text = str(filename or "").strip()
    if not text:
        return ""
    return os.path.splitext(os.path.basename(text))[0]


def build_download_analytics(
    file_records: list[dict[str, Any]],
    task_rows: list[dict[str, Any]],
    records: list[dict[str, Any]],
    *,
    days: int = 30,
    model_type: str = "all",
    table_filter: str = "all",
    limit: int = 8,
    offset: int = 0,
    now_ts: float | None = None,
    host: str | None = None,
) -> dict[str, Any]:
    days = clamp_days(days)
    scope = normalize_model_scope(model_type)
    now_ts = time.time() if now_ts is None else float(now_ts)
    since_ts = window_start_timestamp(now_ts, days)

    by_file_path: dict[str, dict[str, Any]] = {}
    by_version: dict[tuple[str, int], list[dict[str, Any]]] = defaultdict(list)
    for rec in records:
        if rec["file_path"]:
            by_file_path[_norm_path(rec["file_path"])] = rec
        if rec["version_id"] is not None:
            by_version[(rec["model_type"], rec["version_id"])].append(rec)

    def match_rec(row: dict[str, Any]) -> dict[str, Any] | None:
        last_path = _norm_path(row.get("last_file_path"))
        if last_path and last_path in by_file_path:
            return by_file_path[last_path]
        mtype = str(row.get("model_type") or "")
        vid = _to_int(row.get("version_id"))
        cands = by_version.get((mtype, vid), []) if vid is not None else []
        if not cands:
            return None
        if len(cands) == 1:
            return cands[0]
        fid = _to_int(row.get("file_id"))
        stem = _stem(row.get("file_name")).lower()
        for c in cands:
            if fid is not None and fid in c["_file_ids"]:
                return c
        for c in cands:
            if stem and c["file_name"].lower() == stem:
                return c
        return cands[0]

    dates, _ = _date_window(now_ts, days)
    day_buckets = {
        d: {"date": d, "total": 0, "lora": 0, "checkpoint": 0, "embedding": 0} for d in dates
    }

    enriched: list[dict[str, Any]] = []
    used = 0
    never_used = 0
    unmatched = 0
    never_used_bytes = 0
    counts_by_type = {t: 0 for t in MODEL_TYPES}
    active_dates: set[str] = set()

    for row in file_records:
        mtype = str(row.get("model_type") or "lora")
        if mtype not in MODEL_TYPES:
            mtype = "lora"
        if scope != "all" and mtype != scope:
            continue
        ts = float(row.get("downloaded_at") or 0.0)
        if ts < since_ts:
            continue
        d = _local_date_str(ts)
        if d in day_buckets:
            day_buckets[d]["total"] += 1
            day_buckets[d][mtype] += 1
        active_dates.add(d)
        counts_by_type[mtype] += 1

        rec = match_rec(row)
        vid = _to_int(row.get("version_id"))
        fid = _to_int(row.get("file_id"))
        mid = _to_int(row.get("model_id")) or (rec["model_id"] if rec else None)
        if rec is not None:
            if rec["runs"] > 0:
                used += 1
            else:
                never_used += 1
                never_used_bytes += rec["size"]
            name = rec["name"]
            version_name = rec["version_name"]
            base_model = rec["base_model"]
            size = rec["size"]
            runs = rec["runs"]
            file_path = rec["file_path"]
            file_name = rec["file_name"]
            sha = rec["sha256"]
            preview_url = rec["preview_url"]
            nsfw_level = rec["preview_nsfw_level"]
        else:
            unmatched += 1
            name = _stem(row.get("file_name")) or name_fallback(row)
            version_name = ""
            base_model = ""
            size = None
            runs = None
            file_path = ""
            file_name = str(row.get("file_name") or "")
            sha = ""
            preview_url = ""
            nsfw_level = 0

        source_url = (
            build_civitai_model_page_url(mid, vid, host=host)
            if mid is not None and vid is not None
            else None
        )
        enriched.append(
            {
                "key": f"{mtype}:{vid}:{fid}",
                "model_type": mtype,
                "version_id": vid,
                "file_id": fid,
                "model_id": mid,
                "file_name": file_name,
                "name": name,
                "version_name": version_name,
                "base_model": base_model,
                "downloaded_at": ts,
                "matched": rec is not None,
                "size": size,
                "runs": runs,
                "file_path": file_path,
                "sha256": sha,
                "preview_url": preview_url,
                "preview_nsfw_level": nsfw_level,
                "source_url": source_url,
            }
        )

    daily = [day_buckets[d] for d in dates]
    total_files = used + never_used + unmatched

    tf = table_filter if table_filter in ("all", "never_used", "used", "lora", "checkpoint", "embedding") else "all"
    if tf == "never_used":
        filtered = [e for e in enriched if e["matched"] and e["runs"] == 0]
    elif tf == "used":
        filtered = [e for e in enriched if e["matched"] and (e["runs"] or 0) > 0]
    elif tf in MODEL_TYPES:
        filtered = [e for e in enriched if e["model_type"] == tf]
    else:
        filtered = enriched

    limit = max(1, min(int(limit or 8), 100))
    offset = max(0, int(offset or 0))
    page_items = filtered[offset : offset + limit]

    task_completed = 0
    task_failed = 0
    task_canceled = 0
    bytes_completed = 0
    attention: list[dict[str, Any]] = []
    for row in task_rows:
        ts = float(row.get("completed_at") or 0.0)
        if ts < since_ts:
            continue
        status = str(row.get("status") or "")
        if status == "completed":
            task_completed += 1
            b = int(row.get("bytes_downloaded") or 0) or int(row.get("total_bytes") or 0)
            bytes_completed += max(0, b)
            continue
        if status not in ("failed", "canceled"):
            continue
        if status == "failed":
            task_failed += 1
        else:
            task_canceled += 1
        fp = row.get("file_params")
        if isinstance(fp, str):
            try:
                fp = json.loads(fp) if fp.strip() else None
            except ValueError:
                fp = None
        if not isinstance(fp, dict):
            fp = None
        file_name = (fp or {}).get("fileName") or _stem(row.get("file_name") or row.get("file_path"))
        mid = _to_int(row.get("model_id"))
        vid = _to_int(row.get("model_version_id"))
        attention.append(
            {
                "id": row.get("id"),
                "download_id": row.get("download_id"),
                "model_id": mid,
                "model_version_id": vid,
                "name": str(row.get("model_name") or "").strip() or _stem(file_name) or "Download",
                "version_name": str(row.get("version_name") or "").strip(),
                "file_name": str(file_name or ""),
                "status": status,
                "error_kind": classify_error_kind(row.get("error")) if status == "failed" else "canceled",
                "error": str(row.get("error") or ""),
                "bytes_downloaded": int(row.get("bytes_downloaded") or 0),
                "total_bytes": row.get("total_bytes"),
                "completed_at": ts,
                "file_params": fp,
                "source_url": (
                    build_civitai_model_page_url(mid, vid, host=host)
                    if mid is not None and vid is not None
                    else None
                ),
            }
        )

    return {
        "days": days,
        "type": scope,
        "summary": {
            "files": total_files,
            "lora": counts_by_type["lora"],
            "checkpoint": counts_by_type["checkpoint"],
            "embedding": counts_by_type["embedding"],
            "active_days": len(active_dates),
            "used": used,
            "never_used": never_used,
            "unmatched": unmatched,
            "matched": used + never_used,
            "never_used_bytes": never_used_bytes,
        },
        "daily": daily,
        "after_download": {
            "total": total_files,
            "used": used,
            "never_used": never_used,
            "unmatched": unmatched,
            "never_used_bytes": never_used_bytes,
        },
        "table": {
            "items": page_items,
            "total": len(filtered),
            "limit": limit,
            "offset": offset,
            "filter": tf,
        },
        "task_log": {
            "completed": task_completed,
            "failed": task_failed,
            "canceled": task_canceled,
            "bytes_completed": bytes_completed,
            "attention": attention[:500],
            "attention_total": task_failed + task_canceled,
        },
    }


def name_fallback(row: dict[str, Any]) -> str:
    lp = _norm_path(row.get("last_file_path"))
    return _stem(lp) if lp else "Download"
