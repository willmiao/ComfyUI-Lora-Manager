import copy
import pathlib
from unittest.mock import AsyncMock

import pytest

from py.services import civitai_client as civitai_client_module
from py.services.civitai_client import CivitaiClient
from py.services.connectivity_guard import OFFLINE_COOLDOWN_ERROR, OFFLINE_FRIENDLY_MESSAGE
from py.services.errors import RateLimitError, ResourceNotFoundError
from py.services.model_metadata_provider import ModelMetadataProviderManager


class DummyDownloader:
    def __init__(self):
        self.download_calls = []
        self.memory_calls = []
        self.request_calls = []

    async def download_file(self, **kwargs):
        self.download_calls.append(kwargs)
        return True, kwargs["save_path"]

    async def download_to_memory(self, url, use_auth=False):
        self.memory_calls.append({"url": url, "use_auth": use_auth})
        return True, b"bytes", {"content-type": "image/jpeg"}

    async def make_request(self, method, url, use_auth=True, **kwargs):
        self.request_calls.append(
            {"method": method, "url": url, "use_auth": use_auth, "kwargs": kwargs}
        )
        return True, {}


@pytest.fixture(autouse=True)
def reset_singletons():
    CivitaiClient._instance = None
    ModelMetadataProviderManager._instance = None
    civitai_client_module._creator_model_count_cache.clear()
    yield
    CivitaiClient._instance = None
    ModelMetadataProviderManager._instance = None
    civitai_client_module._creator_model_count_cache.clear()


@pytest.fixture
def downloader(monkeypatch):
    instance = DummyDownloader()
    monkeypatch.setattr(civitai_client_module, "get_downloader", AsyncMock(return_value=instance))
    return instance


async def test_download_file_uses_downloader(tmp_path, downloader):
    client = await CivitaiClient.get_instance()
    save_dir = tmp_path / "files"
    save_dir.mkdir()

    success, path = await client.download_file(
        url="https://example.invalid/model",
        save_dir=str(save_dir),
        default_filename="model.safetensors",
    )

    assert success is True
    assert path == str(save_dir / "model.safetensors")
    assert downloader.download_calls[0]["use_auth"] is True


async def test_client_defaults_to_red_api_host(downloader):
    client = await CivitaiClient.get_instance()

    assert client.base_url == "https://civitai.red/api/v1"


async def test_get_model_by_hash_enriches_metadata(monkeypatch, downloader):
    version_payload = {
        "modelId": 123,
        "model": {"description": "", "tags": []},
        "creator": {},
        "images": [
            {"meta": {"comfy": {"foo": "bar"}, "other": "keep"}},
            {"meta": "not-a-dict"},
        ],
    }
    model_payload = {"description": "desc", "tags": ["tag"], "creator": {"username": "user"}}

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        if url.endswith("by-hash/hash"):
            return True, version_payload.copy()
        if url.endswith("/models/123"):
            return True, model_payload
        return False, "unexpected"

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result, error = await client.get_model_by_hash("hash")

    assert error is None
    assert result is not None
    assert result["model"]["description"] == "desc"
    assert result["model"]["tags"] == ["tag"]
    assert result["creator"] == {"username": "user"}
    assert "comfy" not in result["images"][0]["meta"]
    assert result["images"][0]["meta"]["other"] == "keep"


async def test_get_model_by_hash_handles_not_found(monkeypatch, downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return False, "not found"

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result, error = await client.get_model_by_hash("missing")

    assert result is None
    assert error == "Model not found"


async def test_get_model_by_hash_handles_offline_cooldown(downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return False, OFFLINE_COOLDOWN_ERROR

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result, error = await client.get_model_by_hash("missing")

    assert result is None
    assert error == OFFLINE_FRIENDLY_MESSAGE


async def test_get_model_by_hash_propagates_rate_limit(monkeypatch, downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return False, RateLimitError("limited", retry_after=4)

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    with pytest.raises(RateLimitError) as exc_info:
        await client.get_model_by_hash("limited")

    assert exc_info.value.retry_after == 4
    assert exc_info.value.provider == "civitai_api"


async def test_download_preview_image_writes_file(tmp_path, downloader):
    client = await CivitaiClient.get_instance()
    target = tmp_path / "preview" / "image.jpg"

    success = await client.download_preview_image("https://example.invalid/preview", str(target))

    assert success is True
    assert target.exists()
    assert target.read_bytes() == b"bytes"


async def test_download_preview_image_failure(monkeypatch, downloader):
    async def failing_download(url, use_auth=False):
        return False, b"", {}

    downloader.download_to_memory = failing_download

    client = await CivitaiClient.get_instance()
    target = "/tmp/ignored.jpg"

    success = await client.download_preview_image("https://example.invalid/preview", target)

    assert success is False


async def test_get_model_versions_success(monkeypatch, downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return True, {"modelVersions": [{"id": 1}], "type": "LORA", "name": "Model"}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_model_versions("123")

    assert result == {"modelVersions": [{"id": 1}], "type": "LORA", "name": "Model"}


async def test_get_model_versions_raises_on_not_found(monkeypatch, downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return False, {"message": "Resource not found"}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    with pytest.raises(ResourceNotFoundError):
        await client.get_model_versions("missing")


@pytest.mark.parametrize("payload", ["Resource not found", {"error": "No model with id 3390681"}])
async def test_get_model_versions_not_found_explains_id_and_access(payload, downloader, caplog):
    downloader.make_request = AsyncMock(return_value=(False, payload))
    client = await CivitaiClient.get_instance()

    with caplog.at_level("INFO"), pytest.raises(ResourceNotFoundError) as exc_info:
        await client.get_model_versions("3390681")

    message = str(exc_info.value)
    assert "3390681" in message
    assert "/models/<id>" in message
    assert "modelVersionId" in message
    assert "/api/download/models/<id>" in message
    assert "API key" in message
    assert "no longer available" not in caplog.text
    downloader.make_request.assert_awaited_once_with(
        "GET", f"{client.base_url}/models/3390681", use_auth=True
    )


async def test_get_model_versions_raises_on_nested_not_found(monkeypatch, downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return False, {"error": {"message": "Resource not found"}}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    with pytest.raises(ResourceNotFoundError):
        await client.get_model_versions("missing")


async def test_get_model_versions_raises_on_other_errors(monkeypatch, downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return False, {"error": {"message": "Server error"}}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    with pytest.raises(RuntimeError):
        await client.get_model_versions("oops")


async def test_get_model_versions_bulk_success(monkeypatch, downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        assert url.endswith("/models")
        assert kwargs.get("params") == {"ids": "1,2", "nsfw": "true"}
        return True, {
            "items": [
                {
                    "id": 1,
                    "modelVersions": [{"id": 11}],
                    "type": "LORA",
                    "name": "One",
                    "allowNoCredit": True,
                    "allowCommercialUse": ["Sell"],
                    "allowDerivatives": True,
                    "allowDifferentLicense": True,
                },
                {
                    "id": 2,
                    "modelVersions": [],
                    "type": "Checkpoint",
                    "name": "Two",
                    "allowNoCredit": False,
                    "allowCommercialUse": ["Image"],
                    "allowDerivatives": False,
                    "allowDifferentLicense": False,
                },
            ]
        }

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_model_versions_bulk([1, "2", 2])  # pyright: ignore[reportArgumentType]

    assert result == {
        1: {
            "modelVersions": [{"id": 11}],
            "type": "LORA",
            "name": "One",
            "allowNoCredit": True,
            "allowCommercialUse": ["Sell"],
            "allowDerivatives": True,
            "allowDifferentLicense": True,
        },
        2: {
            "modelVersions": [],
            "type": "Checkpoint",
            "name": "Two",
            "allowNoCredit": False,
            "allowCommercialUse": ["Image"],
            "allowDerivatives": False,
            "allowDifferentLicense": False,
        },
    }


async def test_get_model_versions_bulk_handles_errors(monkeypatch, downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return False, "error"

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_model_versions_bulk([1, 2])

    assert result is None


async def test_get_model_version_by_version_id(monkeypatch, downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        if url.endswith("/model-versions/7"):
            return True, {
                "modelId": 321,
                "model": {"description": ""},
                "files": [],
                "images": [{"meta": {"comfy": {"foo": "bar"}, "other": "keep"}}],
            }
        if url.endswith("/models/321"):
            return True, {"description": "desc", "tags": ["tag"], "creator": {"username": "user"}}
        return False, "unexpected"

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_model_version(version_id=7)

    assert result is not None
    assert result["model"]["description"] == "desc"
    assert result["model"]["tags"] == ["tag"]
    assert result["creator"] == {"username": "user"}
    assert "comfy" not in result["images"][0]["meta"]
    assert result["images"][0]["meta"]["other"] == "keep"


async def test_get_model_version_with_model_id_prefers_version_endpoint(monkeypatch, downloader):
    requests = []

    model_payload = {
        "modelVersions": [
            {
                "id": 7,
                "files": [
                    {
                        "type": "Model",
                        "primary": True,
                        "hashes": {"SHA256": "hash7"},
                    }
                ],
            }
        ],
        "description": "desc",
        "tags": ["tag"],
        "creator": {"username": "user"},
        "name": "Model",
        "type": "LORA",
        "nsfw": False,
        "poi": False,
    }

    version_payload = {
        "id": 7,
        "modelId": 99,
        "model": {},
        "files": [],
        "images": [],
    }

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        requests.append(url)
        if url.endswith("/models/99"):
            return True, copy.deepcopy(model_payload)
        if url.endswith("/model-versions/7"):
            return True, copy.deepcopy(version_payload)
        return False, "unexpected"

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_model_version(model_id=99, version_id=7)

    assert result is not None
    assert result["id"] == 7
    assert result["model"]["description"] == "desc"
    assert result["model"]["tags"] == ["tag"]
    assert result["creator"] == {"username": "user"}
    assert requests[0].endswith("/models/99")
    assert requests[1].endswith("/model-versions/7")


async def test_get_model_version_with_model_id_fallbacks_to_hash(monkeypatch, downloader):
    requests = []

    model_payload = {
        "modelVersions": [
            {
                "id": 7,
                "files": [
                    {
                        "type": "Model",
                        "primary": True,
                        "hashes": {"SHA256": "hash7"},
                    }
                ],
            }
        ],
        "description": "desc",
        "tags": ["tag"],
        "creator": {"username": "user"},
        "name": "Model",
        "type": "LORA",
        "nsfw": False,
        "poi": False,
    }

    version_payload = {
        "id": 7,
        "modelId": 99,
        "files": [],
        "images": [],
    }

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        requests.append(url)
        if url.endswith("/models/99"):
            return True, copy.deepcopy(model_payload)
        if url.endswith("/model-versions/7"):
            return False, "boom"
        if url.endswith("/model-versions/by-hash/hash7"):
            return True, copy.deepcopy(version_payload)
        return False, "unexpected"

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_model_version(model_id=99, version_id=7)

    assert result is not None
    assert result["id"] == 7
    assert result["model"]["description"] == "desc"
    assert result["model"]["tags"] == ["tag"]
    assert result["creator"] == {"username": "user"}
    assert requests[1].endswith("/model-versions/7")
    assert requests[2].endswith("/model-versions/by-hash/hash7")


async def test_get_model_version_with_model_id_builds_from_model_data(monkeypatch, downloader):
    model_payload = {
        "modelVersions": [
            {
                "id": 7,
                "files": [],
                "name": "v1",
            }
        ],
        "description": "desc",
        "tags": ["tag"],
        "creator": {"username": "user"},
        "name": "Model",
        "type": "LORA",
        "nsfw": False,
        "poi": False,
    }

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        if url.endswith("/models/99"):
            return True, copy.deepcopy(model_payload)
        if url.endswith("/model-versions/7"):
            return False, "boom"
        if "/model-versions/by-hash/" in url:
            return False, "boom"
        return False, "unexpected"

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_model_version(model_id=99, version_id=7)

    assert result is not None
    assert result["modelId"] == 99
    assert result["model"]["name"] == "Model"
    assert result["model"]["type"] == "LORA"
    assert result["model"]["description"] == "desc"
    assert result["model"]["tags"] == ["tag"]
    assert result["creator"] == {"username": "user"}


async def test_get_model_version_requires_identifier(monkeypatch, downloader):
    client = await CivitaiClient.get_instance()
    result = await client.get_model_version()
    assert result is None


async def test_get_model_version_info_handles_not_found(monkeypatch, downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return False, "not found"

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result, error = await client.get_model_version_info("55")

    assert result is None
    assert error == "Model not found"


async def test_get_model_version_info_success(monkeypatch, downloader):
    expected = {"id": 55, "images": [{"meta": {"comfy": {"foo": "bar"}, "other": "keep"}}]}

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return True, expected

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result, error = await client.get_model_version_info("55")

    assert result == expected
    assert error is None
    assert result is not None
    assert "comfy" not in result["images"][0]["meta"]
    assert result["images"][0]["meta"]["other"] == "keep"


async def test_get_image_info_returns_matching_item(monkeypatch, downloader):
    """When API returns multiple items, return the one matching the requested ID."""
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        # Requested ID is 42, but it's the second item in the response
        return True, {"items": [{"id": 41}, {"id": 42, "name": "target"}, {"id": 43}]}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_image_info("42")

    assert result == {"id": 42, "name": "target"}


async def test_get_image_info_returns_none_when_id_mismatch(monkeypatch, downloader, caplog):
    """When API returns items but none match the requested ID, return None and log warning."""
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        # Requested ID is 999, but API returns different IDs (simulating deleted/hidden image)
        return True, {"items": [{"id": 1}, {"id": 2}, {"id": 3}]}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_image_info("999")

    assert result is None
    # Verify warning was logged
    assert "CivitAI API returned no matching image for requested ID 999" in caplog.text
    assert "Returned 3 item(s) with IDs: [1, 2, 3]" in caplog.text


async def test_get_image_info_handles_missing(monkeypatch, downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return True, {"items": []}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_image_info("42")

    assert result is None


async def test_get_image_info_prefers_red_host_for_red_source(monkeypatch, downloader):
    requested_urls = []

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        requested_urls.append(url)
        return True, {"items": [{"id": 124950237, "name": "target"}]}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_image_info(
        "124950237", source_url="https://civitai.red/images/124950237"
    )

    assert result == {"id": 124950237, "name": "target"}
    assert requested_urls == [
        "https://civitai.red/api/v1/images?imageId=124950237&nsfw=X&withMeta=true"
    ]


async def test_get_image_info_uses_red_host_even_for_red_source(monkeypatch, downloader):
    requested_urls = []

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        requested_urls.append(url)
        return True, {"items": [{"id": 124950237, "name": "target"}]}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_image_info(
        "124950237", source_url="https://civitai.red/images/124950237"
    )

    assert result == {"id": 124950237, "name": "target"}
    assert requested_urls == [
        "https://civitai.red/api/v1/images?imageId=124950237&nsfw=X&withMeta=true",
    ]


async def test_get_image_info_does_not_fall_back_after_request_failure(monkeypatch, downloader):
    requested_urls = []

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        requested_urls.append(url)
        return False, "403 forbidden"

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result = await client.get_image_info(
        "124950237", source_url="https://civitai.red/images/124950237"
    )

    assert result is None
    assert requested_urls == [
        "https://civitai.red/api/v1/images?imageId=124950237&nsfw=X&withMeta=true",
    ]


async def test_get_image_info_handles_invalid_id(monkeypatch, downloader, caplog):
    """When given a non-numeric image ID, return None and log error."""
    client = await CivitaiClient.get_instance()

    result = await client.get_image_info("not-a-number")

    assert result is None
    assert "Invalid image ID format" in caplog.text


async def test_get_user_models_requests_first_page_with_stable_params(downloader):
    request_calls = []

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        request_calls.append({"method": method, "url": url, "kwargs": kwargs})
        return True, {
            "items": [
                {
                    "id": 1,
                    "modelVersions": [
                        {"id": 100, "images": [{"meta": {"comfy": {"x": 1}}}]}
                    ],
                }
            ],
            "metadata": {"nextCursor": "next-token"},
        }

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()
    result = await client.get_user_models("pixel")

    assert result is not None
    assert result["nextCursor"] == "next-token"
    assert len(result["items"]) == 1
    # comfy metadata is still stripped
    assert "comfy" not in result["items"][0]["modelVersions"][0]["images"][0]["meta"]

    call = request_calls[0]
    assert call["method"] == "GET"
    assert call["url"] == "https://civitai.red/api/v1/models"
    params = call["kwargs"]["params"]
    assert params["username"] == "pixel"
    assert params["nsfw"] == "true"
    assert params["limit"] == 100
    assert params["sort"] == "Newest"
    assert params["period"] == "AllTime"
    assert "cursor" not in params


async def test_get_user_models_passes_cursor_and_stringifies_next_cursor(downloader):
    request_calls = []

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        request_calls.append(kwargs)
        return True, {"items": [], "metadata": {"nextCursor": 12345}}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()
    result = await client.get_user_models("pixel", cursor="opaque-token")

    assert request_calls[0]["params"]["cursor"] == "opaque-token"
    assert result == {"items": [], "nextCursor": "12345"}


async def test_get_user_models_without_next_cursor_returns_none_cursor(downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return True, {"items": [{"id": 1, "modelVersions": []}], "metadata": {}}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()
    result = await client.get_user_models("pixel")

    assert result == {"items": [{"id": 1, "modelVersions": []}], "nextCursor": None}


async def test_get_user_models_failure_returns_none(downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return False, "500 server error"

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()
    result = await client.get_user_models("pixel")

    assert result is None


async def test_get_creator_model_count_matches_exact_username(downloader):
    request_calls = []

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        request_calls.append({"url": url, "kwargs": kwargs})
        return True, {
            "items": [
                {"username": "pixelart", "modelCount": 5},
                {"username": "Pixel", "modelCount": 2140},
            ]
        }

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()
    count = await client.get_creator_model_count("pixel")

    assert count == 2140
    assert request_calls[0]["url"] == "https://civitai.red/api/v1/creators"
    assert request_calls[0]["kwargs"]["params"] == {"query": "pixel", "limit": 10}


async def test_get_creator_model_count_without_exact_match_returns_none(downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return True, {"items": [{"username": "pixelart", "modelCount": 5}]}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()
    count = await client.get_creator_model_count("pixel")

    assert count is None


async def test_get_creator_model_count_caches_results(downloader):
    request_count = 0

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        nonlocal request_count
        request_count += 1
        return True, {"items": [{"username": "pixel", "modelCount": 42}]}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    assert await client.get_creator_model_count("pixel") == 42
    # case-insensitive cache key, second call served from cache
    assert await client.get_creator_model_count("Pixel") == 42
    assert request_count == 1


async def test_get_creator_model_count_caches_failures(downloader):
    request_count = 0

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        nonlocal request_count
        request_count += 1
        return False, "500 server error"

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    assert await client.get_creator_model_count("pixel") is None
    assert await client.get_creator_model_count("pixel") is None
    assert request_count == 1


async def test_get_creator_model_count_never_raises(downloader):
    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return True, "unexpected non-dict payload"

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()
    assert await client.get_creator_model_count("pixel") is None


@pytest.mark.parametrize(
    "placeholder_hash",
    [
        "e3b0c44298",  # AutoV2 (10 chars)
        "e3b0c44298fc",  # AutoV3 (12 chars)
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",  # full SHA256
    ],
)
async def test_get_model_by_hash_rejects_empty_placeholder_without_request(downloader, placeholder_hash):
    """The empty-hash placeholder must never be resolved via the by-hash API:
    CivitAI's index can contain polluted entries for it (e.g. a broken SD 1.5
    LoRA whose AutoV3 equals the placeholder)."""
    requested = []

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        requested.append(url)
        return True, {}

    downloader.make_request = fake_make_request

    client = await CivitaiClient.get_instance()

    result, error = await client.get_model_by_hash(placeholder_hash)

    assert result is None
    assert error == "Model not found"
    assert requested == []


async def test_get_version_file_mini_returns_payload(downloader):
    """The mini endpoint returns the raw stored filename (#1100)."""
    client = await CivitaiClient.get_instance()

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        assert method == "GET"
        assert url.endswith("/model-versions/mini/3284136")
        assert kwargs.get("params") == {"modelFileId": 3168412}
        assert use_auth is True
        return True, {"fileName": "CyberRealistic_zit_v8.0_bf16.safetensors"}

    downloader.make_request = fake_make_request

    result = await client.get_version_file_mini(3284136, 3168412)

    assert result == {"fileName": "CyberRealistic_zit_v8.0_bf16.safetensors"}


async def test_get_version_file_mini_returns_none_on_failure(downloader):
    client = await CivitaiClient.get_instance()

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return False, "Model file 2 not found in version 1"

    downloader.make_request = fake_make_request

    assert await client.get_version_file_mini(1, 2) is None


async def test_get_version_file_mini_propagates_rate_limit(downloader):
    client = await CivitaiClient.get_instance()

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return False, RateLimitError("limited", retry_after=1.0)

    downloader.make_request = fake_make_request

    with pytest.raises(RateLimitError):
        await client.get_version_file_mini(1, 2)


async def test_get_model_prices_parses_public_page(downloader):
    """Prices come from the page payload, read anonymously (no API key)."""
    client = await CivitaiClient.get_instance()
    page_html = (
        '<script id="__NEXT_DATA__" type="application/json">'
        '{"props":{"pageProps":{"trpcState":{"json":{"queries":['
        '{"queryKey":[["model","getById"],{"input":{"id":7}}],"state":{"data":'
        '{"modelVersions":[{"id":42,"paidAccess":{"endsAt":null,'
        '"timeframeDays":null,"terms":{"download":{"price":5000}},'
        '"sale":null}}]}}}]}}}}}</script>'
    )

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        assert method == "GET"
        assert "/models/7" in url
        assert use_auth is False
        assert kwargs.get("custom_headers", {}).get("Accept") == "text/html"
        return True, page_html

    downloader.make_request = fake_make_request

    result = await client.get_model_prices(7)

    assert result is not None
    assert result[42]["price_buzz"] == 5000


async def test_get_model_prices_returns_none_on_unusable_page(downloader):
    client = await CivitaiClient.get_instance()

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return True, "<html><body>challenge</body></html>"

    downloader.make_request = fake_make_request

    assert await client.get_model_prices(7) is None


async def test_get_model_prices_rejects_json_body(downloader):
    """A JSON response is not the page; it must not be parsed as one."""
    client = await CivitaiClient.get_instance()

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return True, {"error": "nope"}

    downloader.make_request = fake_make_request

    assert await client.get_model_prices(7) is None


async def test_get_model_prices_propagates_rate_limit(downloader):
    client = await CivitaiClient.get_instance()

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        return False, RateLimitError("limited", retry_after=1.0)

    downloader.make_request = fake_make_request

    with pytest.raises(RateLimitError):
        await client.get_model_prices(7)


# --- Model page host fallback -------------------------------------------------

_PAGE_FIXTURE = (
    pathlib.Path(__file__).resolve().parents[1]
    / "utils"
    / "fixtures"
    / "civitai_model_page_paid.html"
)


def _page_html() -> str:
    return _PAGE_FIXTURE.read_text(encoding="utf-8")


async def test_get_model_prices_falls_back_when_the_preferred_host_refuses(
    downloader, monkeypatch
):
    """civitai.red refuses non-browser clients (Cloudflare); the price must still
    be readable from a host that answers. This is the user-visible bug: with
    civitai_host=civitai.red every fetch used to fail."""

    client = await CivitaiClient.get_instance()
    monkeypatch.setattr(client, "_page_host", lambda: "civitai.red")
    seen = []

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        seen.append(url)
        if "civitai.red" in url:
            return False, "Access forbidden"
        return True, _page_html()

    downloader.make_request = fake_make_request

    result = await client.get_model_prices(4242)

    assert result is not None
    assert result[1001]["price_buzz"] == 5000
    assert seen[0].startswith("https://civitai.red/")
    assert any("civitai.com" in url for url in seen)
    # The working host is remembered and the refusing one is parked.
    assert client._page_host_preference == "civitai.com"
    assert "civitai.red" in client._page_host_blocked


async def test_get_model_prices_reuses_the_working_host(downloader, monkeypatch):
    client = await CivitaiClient.get_instance()
    monkeypatch.setattr(client, "_page_host", lambda: "civitai.red")
    calls = []

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        calls.append(url)
        if "civitai.red" in url:
            return False, "Access forbidden"
        return True, _page_html()

    downloader.make_request = fake_make_request

    await client.get_model_prices(4242)
    calls.clear()
    await client.get_model_prices(4242)

    # Second time around the parked host is not retried.
    assert calls and all("civitai.red" not in url for url in calls)


async def test_get_model_prices_returns_none_when_no_host_can_serve(downloader, monkeypatch):
    """Mature models: 404 on civitai.com/green, challenge on civitai.red."""

    client = await CivitaiClient.get_instance()
    monkeypatch.setattr(client, "_page_host", lambda: "civitai.com")

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        if "civitai.red" in url:
            return False, "Access forbidden"
        return False, "Resource not found"

    downloader.make_request = fake_make_request

    assert await client.get_model_prices(2981320) is None


async def test_get_model_prices_does_not_park_a_host_on_404(downloader, monkeypatch):
    """A 404 is model-specific (mature content hidden anonymously), not a reason
    to stop using the host for other models."""

    client = await CivitaiClient.get_instance()
    monkeypatch.setattr(client, "_page_host", lambda: "civitai.com")

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        if "civitai.com" in url:
            return False, "Resource not found"
        return False, "Access forbidden"

    downloader.make_request = fake_make_request

    await client.get_model_prices(1)

    assert "civitai.com" not in client._page_host_blocked
    assert "civitai.red" in client._page_host_blocked


async def test_get_enriched_versions_by_hashes_filters_and_enriches(downloader):
    first_hash = "a" * 64
    second_hash = "b" * 64
    requests = []

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        requests.append((method, url, kwargs))
        if method == "POST":
            return True, [
                {
                    "modelId": 123,
                    "files": [
                        "invalid-file-entry",
                        {"hashes": "invalid-hashes"},
                        {"hashes": {"SHA256": first_hash}},
                    ],
                    "images": [{"meta": {"comfy": {"remove": True}}}],
                },
                {
                    "modelId": 123,
                    "files": [{"hashes": {"SHA256": second_hash.upper()}}],
                },
            ]
        if method == "GET" and url.endswith("/models"):
            return True, {
                "items": [{
                    "id": 123,
                    "description": "desc",
                    "tags": ["tag"],
                    "creator": {"username": "creator"},
                }]
            }
        return False, "unexpected"

    downloader.make_request = fake_make_request
    client = await CivitaiClient.get_instance()

    versions, resolved, complete = await client.get_enriched_versions_by_hashes(
        [first_hash, second_hash, "not-a-sha", "g" * 64]
    )

    assert set(versions) == {first_hash, second_hash}
    assert resolved == {first_hash, second_hash}
    assert complete is True
    assert versions[first_hash]["model"]["description"] == "desc"
    assert versions[first_hash]["model"]["tags"] == ["tag"]
    assert versions[first_hash]["creator"] == {"username": "creator"}
    assert "comfy" not in versions[first_hash]["images"][0]["meta"]
    assert requests[0][2]["json"] == sorted([first_hash, second_hash])
    assert requests[1][2]["params"]["ids"] == "123"
    assert len(requests) == 2


def _rich_version_images(start_id: int, count: int = 10) -> list[dict]:
    return [
        {
            "hash": f"hash-{start_id + i}",
            "url": f"https://image.civitai.com/example/{start_id + i}.jpeg",
            "width": 1024,
            "height": 1536,
            "nsfwLevel": 1,
            "meta": {"prompt": f"existing-{i}"},
        }
        for i in range(count)
    ]


def _lean_model_images(start_id: int, count: int) -> list[dict]:
    return [
        {
            "hash": f"hash-{start_id + i}",
            "url": f"https://image.civitai.com/example/{start_id + i}.jpeg",
            "width": 1024,
            "height": 1536,
            "nsfwLevel": 1,
        }
        for i in range(count)
    ]


async def test_get_model_version_backfills_gallery_images_with_metadata(monkeypatch, downloader):
    requests = []
    model_payload = {
        "modelVersions": [
            {"id": 7, "files": [], "images": _lean_model_images(1000, 20)},
        ],
        "description": "desc",
        "tags": ["tag"],
        "creator": {"username": "user"},
    }
    version_payload = {
        "id": 7,
        "modelId": 99,
        "model": {},
        "files": [],
        "images": _rich_version_images(1000, 10),
    }

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        requests.append({"method": method, "url": url, "use_auth": use_auth, "kwargs": kwargs})
        if url.endswith("/models/99"):
            return True, copy.deepcopy(model_payload)
        if url.endswith("/model-versions/7"):
            return True, copy.deepcopy(version_payload)
        if url.endswith("/images"):
            return True, {
                "items": [
                    {
                        "id": 1000 + i,
                        "hasMeta": True,
                        "meta": {
                            "id": 1000 + i,
                            "meta": {"prompt": f"extra-{i}", "comfy": {"x": 1}},
                        },
                    }
                    for i in range(10, 20)
                ]
            }
        return False, "unexpected"

    downloader.make_request = fake_make_request
    client = await CivitaiClient.get_instance()

    result = await client.get_model_version(model_id=99, version_id=7)

    assert result is not None
    images = result["images"]
    assert len(images) == 20
    assert [image["hash"] for image in images] == [f"hash-{1000 + i}" for i in range(20)]
    assert images[0]["meta"] == {"prompt": "existing-0"}
    assert images[15]["hasMeta"] is True
    assert images[15]["meta"] == {"prompt": "extra-15"}
    image_requests = [request for request in requests if request["url"].endswith("/images")]
    assert len(image_requests) == 1
    assert image_requests[0]["use_auth"] is True
    params = image_requests[0]["kwargs"]["params"]
    assert params["ids"] == ",".join(str(1000 + i) for i in range(10, 20))
    assert params["withMeta"] == "true"
    assert params["nsfw"] == "X"
    assert params["limit"] == 100


async def test_get_model_version_keeps_appended_images_when_image_batch_fails(
    monkeypatch, downloader
):
    model_payload = {
        "modelVersions": [
            {"id": 7, "files": [], "images": _lean_model_images(1000, 20)},
        ],
        "description": "desc",
        "tags": [],
        "creator": {"username": "user"},
    }
    version_payload = {
        "id": 7,
        "modelId": 99,
        "model": {},
        "files": [],
        "images": _rich_version_images(1000, 10),
    }

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        if url.endswith("/models/99"):
            return True, copy.deepcopy(model_payload)
        if url.endswith("/model-versions/7"):
            return True, copy.deepcopy(version_payload)
        if url.endswith("/images"):
            return False, "boom"
        return False, "unexpected"

    downloader.make_request = fake_make_request
    client = await CivitaiClient.get_instance()

    result = await client.get_model_version(model_id=99, version_id=7)

    assert result is not None
    assert len(result["images"]) == 20
    assert result["images"][15]["hash"] == "hash-1015"
    assert "meta" not in result["images"][15]


async def test_get_model_version_info_does_not_fetch_model_or_images(monkeypatch, downloader):
    requests = []

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        requests.append(url)
        if url.endswith("/model-versions/55"):
            return True, {"id": 55, "modelId": 123, "images": _rich_version_images(1000, 2)}
        return False, "unexpected"

    downloader.make_request = fake_make_request
    client = await CivitaiClient.get_instance()

    result, error = await client.get_model_version_info("55")

    assert error is None
    assert result is not None
    assert result["id"] == 55
    assert requests == ["https://civitai.red/api/v1/model-versions/55"]


async def test_get_enriched_versions_by_hashes_batches_missing_image_metadata(
    monkeypatch, downloader
):
    first_hash = "a" * 64
    second_hash = "b" * 64
    requests = []

    def images_with_extra(version_id: int, start_id: int, extra_hash: str, extra_id: int):
        return _lean_model_images(start_id, 10) + [
            {
                "hash": extra_hash,
                "url": f"https://image.civitai.com/example/{extra_id}.jpeg",
            }
        ]

    async def fake_make_request(method, url, use_auth=True, **kwargs):
        requests.append({"method": method, "url": url, "use_auth": use_auth, "kwargs": kwargs})
        if method == "POST":
            return True, [
                {
                    "id": 70,
                    "modelId": 123,
                    "files": [{"hashes": {"SHA256": first_hash}}],
                    "images": _rich_version_images(1000, 10),
                },
                {
                    "id": 71,
                    "modelId": 456,
                    "files": [{"hashes": {"SHA256": second_hash}}],
                    "images": _rich_version_images(2000, 10),
                },
            ]
        if method == "GET" and url.endswith("/models"):
            return True, {
                "items": [
                    {
                        "id": 123,
                        "description": "desc1",
                        "tags": ["tag1"],
                        "creator": {"username": "c1"},
                        "modelVersions": [
                            {"id": 70, "images": images_with_extra(70, 1000, "extra-70", 1700)}
                        ],
                    },
                    {
                        "id": 456,
                        "description": "desc2",
                        "tags": ["tag2"],
                        "creator": {"username": "c2"},
                        "modelVersions": [
                            {"id": 71, "images": images_with_extra(71, 2000, "extra-71", 2700)}
                        ],
                    },
                ]
            }
        if method == "GET" and url.endswith("/images"):
            assert kwargs["params"]["ids"] == "1700,2700"
            return True, {
                "items": [
                    {
                        "id": 1700,
                        "meta": {"id": 1700, "meta": {"prompt": "p70", "comfy": {"x": 1}}},
                    },
                    {"id": 2700, "meta": {"id": 2700, "meta": {"prompt": "p71"}}},
                ]
            }
        return False, "unexpected"

    downloader.make_request = fake_make_request
    client = await CivitaiClient.get_instance()

    versions, resolved, complete = await client.get_enriched_versions_by_hashes(
        [first_hash, second_hash]
    )

    assert complete is True
    assert resolved == {first_hash, second_hash}
    version_images = versions[first_hash]["images"]
    assert len(version_images) == 11
    assert version_images[-1]["meta"] == {"prompt": "p70"}
    assert versions[second_hash]["images"][-1]["meta"] == {"prompt": "p71"}
    image_requests = [request for request in requests if request["url"].endswith("/images")]
    assert len(image_requests) == 1
    assert image_requests[0]["method"] == "GET"
