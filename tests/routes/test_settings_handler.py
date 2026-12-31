import json
from typing import Any

import pytest

from py.config import config
from py.routes.handlers.misc_handlers import SettingsHandler


class FakeRequest:
    def __init__(self, *, json_data=None):
        self._json_data = json_data or {}

    async def json(self):
        return self._json_data


class DummySettings:
    pass


def json_payload(response) -> Any:
    """Decode the JSON body of a web.Response, asserting it is not null."""
    text = response.text
    assert text is not None
    return json.loads(text)


class DummyDownloader:
    async def refresh_session(self):  # pragma: no cover - helper
        return None


async def dummy_downloader_factory():  # pragma: no cover - helper
    return DummyDownloader()


async def noop_async(*_args, **_kwargs):  # pragma: no cover - helper
    return None


@pytest.fixture
def handler():
    return SettingsHandler(
        settings_service=DummySettings(),
        metadata_provider_updater=noop_async,
        downloader_factory=dummy_downloader_factory,
    )


class DummySettingsForGet:
    def __init__(self, values=None):
        self._values = dict(values or {})
        self.settings_file = "/tmp/settings.json"
        self.set_calls = []

    def keys(self):
        return self._values.keys()

    def get(self, key, default=None):
        return self._values.get(key, default)

    def set(self, key, value):
        self.set_calls.append((key, value))
        self._values[key] = value

    def get_startup_messages(self):
        return []


def make_get_handler(values=None) -> SettingsHandler:
    return SettingsHandler(
        settings_service=DummySettingsForGet(values),
        metadata_provider_updater=noop_async,
        downloader_factory=dummy_downloader_factory,
    )


@pytest.fixture
def patch_other_models_availability(monkeypatch):
    monkeypatch.setattr(
        config,
        "get_other_models_availability",
        lambda: {"available": False},
    )


@pytest.mark.asyncio
async def test_get_settings_masks_proxy_password(
    monkeypatch, patch_other_models_availability
):
    monkeypatch.delenv("LORA_MANAGER_STANDALONE", raising=False)
    handler = make_get_handler({"proxy_password": "secret", "proxy_host": "proxy"})

    response = await handler.get_settings(FakeRequest())
    settings = json_payload(response)["settings"]

    assert response.status == 200
    assert "proxy_password" not in settings
    assert settings["proxy_password_set"] is True
    assert settings["proxy_host"] == "proxy"


@pytest.mark.asyncio
async def test_get_settings_plugin_mode_hides_folder_paths(
    monkeypatch, patch_other_models_availability
):
    monkeypatch.delenv("LORA_MANAGER_STANDALONE", raising=False)
    handler = make_get_handler(
        {
            "language": "en",
            "folder_paths": {"loras": ["/models/loras"]},
        }
    )

    response = await handler.get_settings(FakeRequest())
    payload = json_payload(response)

    assert response.status == 200
    settings = payload["settings"]
    assert settings["standalone_mode"] is False
    assert "folder_paths" not in settings
    assert "folder_path_schema" not in settings


@pytest.mark.asyncio
async def test_get_settings_standalone_exposes_folder_paths_and_schema(
    monkeypatch, patch_other_models_availability
):
    monkeypatch.setenv("LORA_MANAGER_STANDALONE", "1")
    folder_paths = {"loras": ["/models/loras"], "vae": ["/models/vae"]}
    handler = make_get_handler({"language": "en", "folder_paths": folder_paths})

    response = await handler.get_settings(FakeRequest())
    payload = json_payload(response)

    assert response.status == 200
    settings = payload["settings"]
    assert settings["standalone_mode"] is True
    assert settings["folder_paths"] == folder_paths

    schema = settings["folder_path_schema"]
    core_keys = [entry["key"] for entry in schema if entry["category"] == "core"]
    assert core_keys == ["loras", "checkpoints", "unet", "embeddings"]
    other_entries = {entry["key"]: entry for entry in schema if entry["category"] == "other"}
    assert other_entries["vae"]["sub_type"] == "vae"
    assert other_entries["text_encoders"]["sub_type"] == "text_encoder"


@pytest.mark.asyncio
async def test_update_settings_passes_folder_paths_through(
    monkeypatch, patch_other_models_availability
):
    monkeypatch.setenv("LORA_MANAGER_STANDALONE", "1")
    handler = make_get_handler({"folder_paths": {}})
    new_paths = {"loras": ["/models/loras"]}

    response = await handler.update_settings(
        FakeRequest(json_data={"folder_paths": new_paths})
    )
    payload = json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert handler._settings.set_calls == [("folder_paths", new_paths)]


@pytest.mark.asyncio
async def test_get_settings_standalone_filters_template_placeholders(
    monkeypatch, patch_other_models_availability
):
    """Fresh installs are seeded from settings.json.example; its placeholder
    paths must not show up as real values in the Model Paths UI."""
    monkeypatch.setenv("LORA_MANAGER_STANDALONE", "1")
    handler = make_get_handler(
        {
            "folder_paths": {
                "loras": ["C:/path/to/your/loras_folder", "/real/loras"],
                "vae": ["C:/path/to/another/vae_folder"],
            }
        }
    )
    handler._settings.get_template_folder_path_placeholders = lambda: {
        "C:/path/to/your/loras_folder",
        "C:/path/to/another/vae_folder",
    }

    response = await handler.get_settings(FakeRequest())
    payload = json_payload(response)

    assert response.status == 200
    assert payload["settings"]["folder_paths"] == {
        "loras": ["/real/loras"],
        "vae": [],
    }


@pytest.mark.asyncio
async def test_get_settings_exposes_workflow_path_in_plugin_mode(
    monkeypatch, patch_other_models_availability
):
    """The workflow library folder is LoRA-Manager-owned in both modes, so it
    syncs to the frontend even where host-owned folder_paths stay hidden."""
    monkeypatch.delenv("LORA_MANAGER_STANDALONE", raising=False)
    handler = make_get_handler({"language": "en"})
    handler._settings.get_workflow_path = lambda: "/library/workflows"

    response = await handler.get_settings(FakeRequest())
    payload = json_payload(response)

    assert response.status == 200
    settings = payload["settings"]
    assert settings["standalone_mode"] is False
    assert "folder_paths" not in settings
    assert settings["workflow_path"] == "/library/workflows"
    # Companion extension compatibility: a one-item list mirrors the single path.
    assert settings["workflow_folder_paths"] == ["/library/workflows"]


@pytest.mark.asyncio
async def test_get_settings_workflow_path_fallback_when_stub_lacks_method(
    monkeypatch, patch_other_models_availability
):
    monkeypatch.delenv("LORA_MANAGER_STANDALONE", raising=False)
    handler = make_get_handler({"language": "en"})

    response = await handler.get_settings(FakeRequest())
    payload = json_payload(response)

    assert response.status == 200
    assert payload["settings"]["workflow_path"] == ""
    assert payload["settings"]["workflow_folder_paths"] == []


@pytest.mark.asyncio
async def test_update_settings_saves_workflow_path_via_generic_set(
    monkeypatch, patch_other_models_availability
):
    """workflow_path is a normal setting; SettingsManager.set() applies the new
    root live, so the handler must not need a dedicated merge branch."""
    monkeypatch.delenv("LORA_MANAGER_STANDALONE", raising=False)
    handler = make_get_handler({"language": "en"})

    response = await handler.update_settings(
        FakeRequest(json_data={"workflow_path": "/library/workflows"})
    )
    payload = json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert handler._settings.set_calls == [("workflow_path", "/library/workflows")]
    assert handler._settings._values["workflow_path"] == "/library/workflows"
@pytest.mark.asyncio
async def test_update_settings_rejects_invalid_batch_atomically():
    class AtomicStubSettings:
        def __init__(self):
            self.data = {"language": "en"}
            self.set_calls = []

        def get(self, key, default=None):
            return self.data.get(key, default)

        def set(self, key, value):
            self.set_calls.append((key, value))
            self.data[key] = value

    for bad_patch in (
        {"language": "de", "example_images_path": "/nonexistent-example-root-xyz"},
        {"language": "de", "update_channel": "not-a-channel"},
    ):
        stub = AtomicStubSettings()
        handler_obj = SettingsHandler(
            settings_service=stub,
            metadata_provider_updater=noop_async,
            downloader_factory=dummy_downloader_factory,
        )
        response = await handler_obj.update_settings(FakeRequest(json_data=bad_patch))
        payload = json_payload(response)
        assert payload["success"] is False
        assert stub.set_calls == []
        assert stub.data == {"language": "en"}


@pytest.mark.asyncio
async def test_update_settings_rejects_structured_invalid_batches_atomically():
    class StubSettings:
        def __init__(self):
            self.data = {
                "language": "en",
                "folder_paths": {"loras": ["/configured/loras"], "checkpoints": []},
                "extra_folder_paths": {"loras": ["/extra/loras"]},
            }
            self.set_calls = []

        def get(self, key, default=None):
            return self.data.get(key, default)

        def set(self, key, value):
            self.set_calls.append((key, value))
            self.data[key] = value

    bad_payloads = [
        {"download_path_templates": {"lora": "../escape"}},
        {"download_filename_templates": {"lora": "bad/name"}},
        {"base_model_path_mappings": {"Flux": "../bad"}},
        {"priority_tags": {"lora": "dup, DUP"}},
        {"download_root_rules": {"loras": [{"match_type": "tag", "match": ["ok"], "root": "/unconfigured"}]}},
    ]
    for bad in bad_payloads:
        stub = StubSettings()
        h = SettingsHandler(
            settings_service=stub,
            metadata_provider_updater=noop_async,
            downloader_factory=dummy_downloader_factory,
        )
        mixed = {"language": "de", **bad}
        resp = await h.update_settings(FakeRequest(json_data=mixed))
        body = json_payload(resp)
        assert body["success"] is False and body.get("error"), (bad, body)
        assert stub.set_calls == []
        assert stub.data["language"] == "en"


@pytest.mark.asyncio
async def test_update_settings_accepts_valid_structured_batches():
    class StubSettings:
        def __init__(self):
            self.data = {
                "folder_paths": {"loras": ["/configured/loras"]},
                "extra_folder_paths": {},
            }
            self.set_calls = []

        def get(self, key, default=None):
            return self.data.get(key, default)

        def set(self, key, value):
            self.set_calls.append((key, value))
            self.data[key] = value

    stub = StubSettings()
    h = SettingsHandler(
        settings_service=stub,
        metadata_provider_updater=noop_async,
        downloader_factory=dummy_downloader_factory,
    )
    payload_data = {
        "download_filename_templates": {"lora": "{model_name}-{hash_short}", "checkpoint": ""},
        "download_path_templates": {"lora": "{base_model}/{first_tag}"},
        "priority_tags": {"lora": "character(char), style"},
        "download_root_rules": {
            "loras": [{"match_type": "tag", "match": ["anime"], "root": "/configured/loras"}],
        },
    }
    resp = await h.update_settings(FakeRequest(json_data=payload_data))
    body = json_payload(resp)
    assert body["success"] is True
    assert len(stub.set_calls) == len(payload_data)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("saved", "patch", "expected"),
    [
        # Another provider's key is dropped on the switch, however it is made.
        ({}, {"llm_provider": "aiapi-network"}, ""),
        ({}, {"llm_provider": "aiapi-network", "llm_api_key": "  "}, ""),
        ({"llm_provider": "openai"}, {"llm_provider": "aiapi-network"}, ""),
        (
            {"llm_provider": "custom"},
            {"llm_api_base": "https://api.aiapi.network/v1"},
            "",
        ),
        # A new key in the same save is kept.
        ({}, {"llm_provider": "aiapi-network", "llm_api_key": "new-key"}, "new-key"),
        # Already on AI API, or switching to another provider: unchanged.
        (
            {"llm_provider": "aiapi-network"},
            {"llm_provider": "aiapi-network", "llm_model": "gpt-6.1-terra"},
            "old-key",
        ),
        (
            {"llm_provider": "aiapi-network"},
            {"llm_api_base": "https://api.aiapi.network/v1"},
            "old-key",
        ),
        ({"llm_provider": "openai"}, {"llm_provider": "openrouter"}, "old-key"),
    ],
)
async def test_switch_to_aiapi_network_needs_its_own_key(saved, patch, expected):
    settings = DummySettingsForGet({"llm_api_key": "old-key", **saved})
    handler = SettingsHandler(
        settings_service=settings,
        metadata_provider_updater=noop_async,
        downloader_factory=dummy_downloader_factory,
    )

    response = await handler.update_settings(FakeRequest(json_data=patch))

    assert json_payload(response)["success"] is True
    assert settings.get("llm_api_key") == expected


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("saved_provider", "expected"), [("openai", ""), ("aiapi-network", "saved-key")]
)
async def test_model_list_gets_the_key_only_from_its_own_provider(
    monkeypatch, saved_provider, expected
):
    calls = []

    async def fake_models(provider_id, api_key=""):
        calls.append((provider_id, api_key))
        return []

    monkeypatch.setattr(
        "py.routes.handlers.misc_handlers.get_provider_model_ids", fake_models
    )
    handler = make_get_handler(
        {"llm_provider": saved_provider, "llm_api_key": "saved-key"}
    )
    request = FakeRequest()
    request.query = {"provider": "aiapi-network"}

    await handler.get_llm_models(request)

    assert calls == [("aiapi-network", expected)]
