"""Unit tests for Studio Console Statistics aggregation and download sources."""

from __future__ import annotations

import time
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest

from py.services.download_queue_service import DownloadQueueService
from py.services.downloaded_version_history_service import DownloadedVersionHistoryService
from py.services.stats_dashboard_service import (
    build_dashboard,
    build_download_analytics,
    build_models_page,
    classify_error_kind,
    collect_models,
    window_start_timestamp,
)

NOW = datetime(2026, 12, 26, 15, 0, 0).timestamp()


def _iso_days_ago(n: int) -> str:
    base = datetime.fromtimestamp(NOW).replace(hour=0, minute=0, second=0, microsecond=0)
    return (base - timedelta(days=n)).strftime("%Y-%m-%d")


def _ts_days_ago(n: int, hour: int = 12) -> float:
    base = datetime.fromtimestamp(NOW).replace(hour=hour, minute=0, second=0, microsecond=0)
    return (base - timedelta(days=n)).timestamp()


def _item(
    sha: str,
    name: str,
    *,
    size: int = 1000,
    base: str = "Krea 2",
    model_id: int | None = None,
    version_id: int | None = None,
    tags: list[str] | None = None,
    folder: str = "loras/Krea2",
    modified: float = 1_700_000_000.0,
    version_name: str = "v1",
) -> dict:
    civ: dict = {}
    if version_id is not None:
        civ["id"] = version_id
    if model_id is not None:
        civ["modelId"] = model_id
    return {
        "sha256": sha.upper(),  # uppercase on purpose: usage keys are lowercase
        "model_name": name,
        "file_name": name.lower().replace(" ", "-"),
        "file_path": f"/nvme/models/{folder}/{name.lower().replace(' ', '-')}.safetensors",
        "size": size,
        "base_model": base,
        "folder": folder,
        "tags": tags or [],
        "modified": modified,
        "civitai": civ,
    }


def _usage_map(items: list[tuple[str, int, dict[str, int]]]) -> dict:
    return {sha.lower(): {"total": total, "history": hist} for sha, total, hist in items}


def test_collect_models_usage_superseded_and_public_shape() -> None:
    d_today, d_yesterday = _iso_days_ago(0), _iso_days_ago(1)
    lora_items = [
        _item("aaa", "Old Unused", model_id=10, version_id=100, size=500),
        _item("bbb", "New Used", model_id=10, version_id=200, size=800, tags=["Style", "style", {"name": "Art"}]),
        _item("ccc", "Old Still Used", model_id=11, version_id=300, size=300),
        _item("ddd", "New Unused", model_id=11, version_id=400, size=400),
        _item("eee", "Mid Old", model_id=12, version_id=500, size=600),
        _item("fff", "Mid Newer Used", model_id=12, version_id=600, size=600),
        _item("ggg", "Max Newest", model_id=12, version_id=700, size=600),
    ]
    usage = {
        "loras": _usage_map([
            ("aaa", 0, {}),
            ("bbb", 12, {d_today: 2, d_yesterday: 10}),
            ("ccc", 7, {d_today: 1}),
            ("ddd", 0, {}),
            ("eee", 0, {}),
            ("fff", 5, {d_yesterday: 5}),
            ("ggg", 0, {}),
        ]),
    }
    records = collect_models({"lora": lora_items}, usage)
    by_sha = {r["sha256"]: r for r in records}

    assert by_sha["aaa"]["superseded"] is True
    assert by_sha["bbb"]["active_days"] == 2
    assert by_sha["bbb"]["last_used"] == d_today
    assert by_sha["bbb"]["tags"] == ["Style", "Art"]
    assert by_sha["bbb"]["versions_count"] == 2
    # Old version still used itself is not marked superseded.
    assert by_sha["ccc"]["superseded"] is False
    # Intermediate unused version superseded by a newer used one (not necessarily newest).
    assert by_sha["eee"]["superseded"] is True

    public = [k for k in by_sha["aaa"].keys() if k.startswith("_")]
    assert public == ["_history", "_file_ids"]


def test_build_dashboard_summary_timeline_distribution_storage() -> None:
    d_today, d_prev_7 = _iso_days_ago(0), _iso_days_ago(7)
    items = [
        _item("s1", "Alpha", size=1000, base="Krea 2", tags=["portrait"], modified=300),
        _item("s2", "Beta", size=2000, base="Krea 2", tags=["portrait", "anime"], modified=200),
        _item("s3", "Gamma", size=3000, base="Pony", tags=["anime"], modified=100),
    ]
    lora_items = items + [_item("s4", "Unused Pony", size=4000, base="Pony", tags=["anime"], modified=50)]
    for idx, it in enumerate(lora_items):
        it["file_path"] = f"/nvme/models/{it['folder']}/m{idx}.safetensors"
    lora_items[0]["file_path"] = "/hdd/lib/m0.safetensors"
    usage = {
        "total_executions": 45,
        "loras": _usage_map([
            ("s1", 10, {d_today: 4, d_prev_7: 2}),
            ("s2", 20, {d_today: 6}),
        ]),
    }
    records = collect_models({"lora": lora_items}, usage)
    data = build_dashboard(
        records,
        usage,
        days=7,
        roots=["/nvme/models", "/hdd/lib"],
        now_ts=NOW,
    )

    s = data["summary"]
    assert s["total_models"] == 4
    assert s["total_size"] == 10000
    assert s["never_used_count"] == 2
    assert s["never_used_bytes"] == 7000
    assert s["total_generations"] == 45
    assert s["period_runs"] == 10
    assert s["prev_period_runs"] == 2
    assert len(data["usage_timeline"]) == 7
    assert data["usage_timeline"][-1]["current"] == 10
    assert data["usage_timeline"][-1]["previous"] == 2  # today aligns with today - days

    dist = {row["bucket"]: row["count"] for row in data["run_count_distribution"]}
    assert dist == {"0": 2, "1-4": 0, "5-19": 1, "20-99": 1, "100+": 0}

    tags = data["tags_by_runs"]
    assert tags[0] == {"tag": "portrait", "runs": 30, "models": 2}
    assert tags[1] == {"tag": "anime", "runs": 20, "models": 3}

    roots = {r["root"]: r["size"] for r in data["storage"]["by_root"]}
    assert roots["/hdd/lib"] == 1000
    assert roots["/nvme/models"] == 9000

    folders = data["storage"]["top_folders"]
    assert folders[0]["size"] >= folders[-1]["size"]


def test_root_attribution_uses_longest_prefix() -> None:
    lora = [_item("a", "A", size=500, folder="sub")]
    lora[0]["file_path"] = "/nvme/models/loras/sub/a.safetensors"
    records = collect_models({"lora": lora}, {"loras": {}})
    data = build_dashboard(records, {"loras": {}}, roots=["/nvme", "/nvme/models/loras"], now_ts=NOW)
    assert data["storage"]["by_root"][0]["root"] == "/nvme/models/loras"
    assert data["storage"]["by_root"][0]["size"] == 500


def test_build_models_page_filters_sort_and_full_total_bytes() -> None:
    lora = [
        _item("u1", "Unused Big", size=5000),
        _item("u2", "Unused Small", size=1000),
        _item("u3", "Used Medium", size=3000, tags=["gothic"]),
    ]
    usage = {"loras": _usage_map([("u3", 15, {_iso_days_ago(0): 15})])}
    records = collect_models({"lora": lora}, usage)

    page = build_models_page(records, filter_mode="never_used", limit=1, offset=1)
    assert page["total"] == 2
    assert page["bytes"] == 6000  # full filtered sum, not page sum
    assert page["items"][0]["file_name"] == "unused-small"
    assert "size" in page["items"][0] and "history" not in page["items"][0]
    assert "_history" not in page["items"][0]

    qpage = build_models_page(records, filter_mode="all", query="gothic", sort="size")
    assert qpage["total"] == 1 and qpage["items"][0]["name"] == "Used Medium"

    asc_check = build_models_page(records, filter_mode="all", sort="active_days")
    assert asc_check["items"][0]["active_days"] == 1


def test_classify_error_kind() -> None:
    assert classify_error_kind("This model requires payment. Please ensure you have purchased access.") == "payment_required"
    assert classify_error_kind("HTTP 429 Too Many Requests") == "rate_limited"
    assert classify_error_kind("Early Access Restriction: join early access") == "early_access"
    assert classify_error_kind("401 Unauthorized") == "auth"
    assert classify_error_kind("Connection timed out") == "network"
    assert classify_error_kind("Something strange happened") == "other"
    assert classify_error_kind("") == "unknown"


def test_download_analytics_alignment_outcomes_and_task_log() -> None:
    lora = [_item("k1", "Alpha Model", size=1000, version_id=11, model_id=101)]
    ckpt = [_item("k2", "Beta Model", size=5000, base="SDXL", version_id=22, model_id=202)]
    ckpt[0]["file_path"] = "/nvme/models/ckpt/beta.safetensors"
    usage = {"loras": _usage_map([("k1", 3, {_iso_days_ago(2): 3})])}
    records = collect_models({"lora": lora, "checkpoint": ckpt}, usage)

    files = [
        {"model_type": "lora", "version_id": 11, "file_id": 901, "file_name": "alpha.safetensors", "downloaded_at": _ts_days_ago(1), "model_id": 101, "last_file_path": lora[0]["file_path"]},
        {"model_type": "lora", "version_id": 99, "file_id": 902, "file_name": "gone-away.safetensors", "downloaded_at": _ts_days_ago(2), "model_id": 555, "last_file_path": "/nowhere/gone.safetensors"},
        {"model_type": "checkpoint", "version_id": 22, "file_id": 903, "file_name": "beta.safetensors", "downloaded_at": _ts_days_ago(5), "model_id": 202, "last_file_path": ""},
    ]
    tasks = [
        {"id": 1, "status": "completed", "bytes_downloaded": 1048576, "total_bytes": 1048576, "completed_at": _ts_days_ago(2), "file_params": "{}"},
        {"id": 2, "status": "failed", "bytes_downloaded": 0, "error": "This model requires payment.", "model_name": "Paid Model", "version_name": "V1", "model_id": 7, "model_version_id": 8, "file_params": '{"id": 44, "fileName": "paid.safetensors"}', "completed_at": _ts_days_ago(1)},
        {"id": 3, "status": "canceled", "bytes_downloaded": 0, "error": None, "model_name": "Canceled Model", "version_name": "", "file_params": None, "completed_at": _ts_days_ago(0)},
    ]

    data = build_download_analytics(files, tasks, records, days=7, limit=10, now_ts=NOW)
    assert data["summary"]["files"] == 3
    assert data["summary"]["lora"] == 2 and data["summary"]["checkpoint"] == 1
    assert data["after_download"] == {
        "total": 3,
        "used": 1,
        "never_used": 1,  # beta version matched to cached checkpoint version (runs == 0)
        "unmatched": 1,
        "never_used_bytes": 5000,
    }
    assert data["after_download"]["used"] + data["after_download"]["never_used"] + data["after_download"]["unmatched"] == data["summary"]["files"]
    assert sum(d["total"] for d in data["daily"]) == 3
    assert len(data["daily"]) == 7

    # Filtered table does not alter summary/chart totals.
    never_page = build_download_analytics(files, tasks, records, days=7, table_filter="never_used", now_ts=NOW)
    assert never_page["table"]["total"] == 1
    assert never_page["table"]["items"][0]["name"] == "Beta Model"
    assert never_page["summary"]["files"] == 3

    tlog = data["task_log"]
    assert tlog["completed"] == 1 and tlog["failed"] == 1 and tlog["canceled"] == 1
    assert tlog["bytes_completed"] == 1048576
    assert tlog["attention_total"] == 2
    failed_item = next(a for a in tlog["attention"] if a["status"] == "failed")
    assert failed_item["error_kind"] == "payment_required"
    assert failed_item["file_params"]["id"] == 44
    assert failed_item["source_url"] == "https://civitai.com/models/7?modelVersionId=8"

    mirror = build_download_analytics(files, tasks, records, days=7, limit=10, now_ts=NOW, host="civitai.red")
    mirror_failed = next(a for a in mirror["task_log"]["attention"] if a["status"] == "failed")
    assert mirror_failed["source_url"] == "https://civitai.red/models/7?modelVersionId=8"
    assert mirror["table"]["items"][0]["source_url"] == "https://civitai.red/models/101?modelVersionId=11"


def test_download_analytics_model_type_scope() -> None:
    lora = [_item("k1", "Alpha Model", size=1000, version_id=11, model_id=101)]
    ckpt = [_item("k2", "Beta Model", size=5000, base="SDXL", version_id=22, model_id=202)]
    ckpt[0]["file_path"] = "/nvme/models/ckpt/beta.safetensors"
    usage = {"loras": _usage_map([("k1", 3, {_iso_days_ago(2): 3})])}
    records = collect_models({"lora": lora, "checkpoint": ckpt}, usage)
    files = [
        {"model_type": "lora", "version_id": 11, "file_id": 901, "file_name": "alpha.safetensors", "downloaded_at": _ts_days_ago(1), "model_id": 101, "last_file_path": lora[0]["file_path"]},
        {"model_type": "lora", "version_id": 99, "file_id": 902, "file_name": "gone-away.safetensors", "downloaded_at": _ts_days_ago(2), "model_id": 555, "last_file_path": "/nowhere/gone.safetensors"},
        {"model_type": "checkpoint", "version_id": 22, "file_id": 903, "file_name": "beta.safetensors", "downloaded_at": _ts_days_ago(3), "model_id": 202, "last_file_path": ""},
    ]

    lora_data = build_download_analytics(files, [], records, days=7, model_type="lora", now_ts=NOW)
    assert lora_data["type"] == "lora"
    assert lora_data["summary"]["files"] == 2
    assert lora_data["summary"]["lora"] == 2 and lora_data["summary"]["checkpoint"] == 0
    assert lora_data["after_download"] == {
        "total": 2, "used": 1, "never_used": 0, "unmatched": 1, "never_used_bytes": 0,
    }
    assert sum(d["total"] for d in lora_data["daily"]) == 2
    assert sum(d["checkpoint"] for d in lora_data["daily"]) == 0
    assert lora_data["table"]["total"] == 2
    assert all(item["model_type"] == "lora" for item in lora_data["table"]["items"])

    ckpt_data = build_download_analytics(files, [], records, days=7, model_type="checkpoint", now_ts=NOW)
    assert ckpt_data["summary"]["files"] == 1 and ckpt_data["summary"]["checkpoint"] == 1
    assert ckpt_data["table"]["items"][0]["model_type"] == "checkpoint"

    fallback = build_download_analytics(files, [], records, days=7, model_type="invalid", now_ts=NOW)
    assert fallback["type"] == "all" and fallback["summary"]["files"] == 3


def test_window_start_timestamp_is_local_midnight() -> None:
    start = window_start_timestamp(NOW, 7)
    dt = datetime.fromtimestamp(start)
    assert (dt.hour, dt.minute, dt.second) == (0, 0, 0)


@pytest.mark.asyncio
async def test_file_registry_records_ignore_scan_sync_and_join_metadata(tmp_path) -> None:
    db_path = str(tmp_path / "downloaded_versions.sqlite")
    svc = DownloadedVersionHistoryService(
        db_path=db_path,
        settings_manager=SimpleNamespace(get=lambda *a, **k: None),
    )
    try:
        await svc.mark_downloaded(
            "lora", 123, model_id=45, source="download", file_path="/lib/a.safetensors", file_id=77, file_name="a.safetensors"
        )
        # Scanner bulk sync must not create a per-file download record or overwrite timestamps.
        await svc.mark_downloaded_bulk(
            "lora", [{"version_id": 999, "model_id": 999, "file_path": "/lib/scanned.safetensors"}], source="scan"
        )
        await svc.mark_downloaded_bulk(
            "lora", [{"version_id": 123, "model_id": 45, "file_path": "/lib/a.safetensors"}], source="scan"
        )
        records = await svc.get_downloaded_file_records(0)
        assert len(records) == 1
        assert records[0]["version_id"] == 123
        assert records[0]["file_id"] == 77
        assert records[0]["model_id"] == 45
        assert records[0]["last_file_path"] == "/lib/a.safetensors"
    finally:
        svc.close()


@pytest.mark.asyncio
async def test_download_queue_window_rows(tmp_path) -> None:
    svc = DownloadQueueService(db_path=str(tmp_path / "queue.sqlite"))
    try:
        first = await svc.add_to_history(model_name="Old", status="failed")
        cutoff = time.time()
        second = await svc.add_to_history(model_name="Recent", status="completed", bytes_downloaded=100)
        recent_only = await svc.get_history_window_rows(cutoff)
        assert len(recent_only) == 1
        assert all(r["model_name"] == "Recent" for r in recent_only)
        assert any(r["id"] == second for r in recent_only)
        all_rows = await svc.get_history_window_rows(0)
        ids = {r["id"] for r in all_rows}
        assert first in ids and second in ids
    finally:
        svc.close()
