"""Version-list enrichment of CivitAI's per-version ``usageControl``.

The model-level endpoint omits ``usageControl``, so the download review must
backfill it through the batch by-hash endpoint before offering version choices.
"""

import pytest

from py.services.civitai_version_enrichment import (
    enrich_versions_with_usage_control,
)


def _version(version_id, sha256=None, *, usage_control=None, primary=True):
    files = []
    if sha256:
        files.append(
            {
                "id": 1,
                "type": "Model",
                "primary": primary,
                "hashes": {"SHA256": sha256},
            }
        )
    version = {"id": version_id, "name": f"v{version_id}", "files": files}
    if usage_control is not None:
        version["usageControl"] = usage_control
    return version


@pytest.mark.asyncio
async def test_enriches_versions_from_primary_and_fallback_hashes():
    versions = [
        _version(1, "HASH_ONE"),
        _version(2, "HASH_TWO", usage_control="Download"),
        _version(3, "HASH_THREE"),
        _version(4, "HASH_FOUR", primary=False),
    ]
    calls = []

    class Provider:
        async def get_model_versions_by_hashes(self, hashes):
            calls.append(list(hashes))
            return [
                {
                    "id": 1,
                    "usageControl": "Generation",
                    "earlyAccessEndsAt": "2027-01-02T00:00:00Z",
                },
                {
                    "id": 3,
                    "usageControl": "Generation",
                    "canDownload": True,
                },
                {"id": 4, "usageControl": "InternalGeneration"},
            ]

    await enrich_versions_with_usage_control(Provider(), versions)

    # Versions that already carry usageControl are not queried again.
    assert calls == [["HASH_ONE", "HASH_THREE", "HASH_FOUR"]]
    assert versions[0]["usageControl"] == "Generation"
    assert versions[0]["earlyAccessEndsAt"] == "2027-01-02T00:00:00Z"
    assert versions[1]["usageControl"] == "Download"
    assert versions[2]["usageControl"] == "Generation"
    assert versions[2]["canDownload"] is True
    assert versions[3]["usageControl"] == "InternalGeneration"


@pytest.mark.asyncio
async def test_enrichment_batches_hashes_and_tolerates_failures():
    versions = [
        _version(index, f"{index:064X}") for index in range(1, 152)
    ]
    batches = []

    class Provider:
        async def get_model_versions_by_hashes(self, hashes):
            batches.append(len(hashes))
            if len(batches) == 1:
                raise RuntimeError("temporary failure")
            return [{"id": 101, "usageControl": "Generation"}]

    await enrich_versions_with_usage_control(Provider(), versions)

    assert batches == [100, 51]
    assert versions[0].get("usageControl") is None
    assert versions[100]["usageControl"] == "Generation"


@pytest.mark.asyncio
async def test_enrichment_skips_provider_without_hash_support():
    versions = [_version(1, "HASH_ONE")]

    class UnsupportedProvider:
        async def get_model_versions_by_hashes(self, hashes):
            raise NotImplementedError

    await enrich_versions_with_usage_control(UnsupportedProvider(), versions)
    await enrich_versions_with_usage_control(object(), versions)

    assert "usageControl" not in versions[0]
