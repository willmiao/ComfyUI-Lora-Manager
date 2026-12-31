import io
import json
import logging
import os
import platform
import subprocess
import zipfile
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch, MagicMock

import pytest
from aiohttp import web

from py.services.model_hash_index import ModelHashIndex
from py.routes.handlers import misc_handlers
from py.routes.handlers.misc_handlers import (
    BackupHandler,
    DoctorHandler,
    MiscHandlerSet,
    FileSystemHandler,
    HealthCheckHandler,
    LoraCodeHandler,
    ModelLibraryHandler,
    NodeRegistry,
    NodeRegistryHandler,
    ServiceRegistryAdapter,
    SettingsHandler,
    SidecarMigrationHandler,
    TriggerGlossHandler,
    _collect_comfyui_session_logs,
    _is_wsl,
    _wsl_to_windows_path,
    _is_docker,
)
from py.utils.session_logging import (
    reset_standalone_session_logging_for_tests,
    setup_standalone_session_logging,
)
from py.routes.misc_route_registrar import MISC_ROUTE_DEFINITIONS, MiscRouteRegistrar
from py.routes.misc_routes import MiscRoutes
from py.services.errors import ResourceNotFoundError


def _json_payload(response) -> dict[str, Any]:
    """Decode the JSON body of a web.Response, asserting it is not null."""
    text = response.text
    assert text is not None
    return json.loads(text)


def _expected_opener() -> str:
    """The command the handler uses to open a path on this platform."""

    return "explorer" if os.name == "nt" else "xdg-open"


def _posix_only(reason: str):
    """Mark a test that exercises the POSIX open strategy (xdg-open/dbus)."""

    return pytest.mark.skipif(os.name == "nt", reason=reason)


class FakeRequest:
    def __init__(self, *, json_data=None, query=None, method="POST"):
        self._json_data = json_data or {}
        self.query = query or {}
        self.method = method

    async def json(self):
        return self._json_data


class DummySettings:
    def __init__(self, data=None):
        self.data = data or {}
        self.settings = self.data

    def get(self, key, default=None):
        return self.data.get(key, default)

    def is_other_models_enabled(self):
        return bool(self.data.get("enable_other_models", False))

    def is_workflows_enabled(self):
        return bool(self.data.get("enable_workflows", False))

    def get_enabled_other_sub_types(self):
        return list(self.data.get("enabled_other_sub_types") or [])

    def set(self, key, value):
        self.data[key] = value

    def delete(self, key):
        self.data.pop(key, None)

    def keys(self):
        return self.data.keys()


class DummyDownloader:
    def __init__(self):
        self.refreshed = False

    async def refresh_session(self):
        self.refreshed = True


async def noop_async(*_args, **_kwargs):
    return None


async def dummy_downloader_factory():
    return DummyDownloader()


class DummyDoctorScanner:
    def __init__(self, *, model_type='lora', raw_data=None, rebuild_error=None, hash_index=None):
        self.model_type = model_type
        self._raw_data = list(raw_data or [])
        self._rebuild_error = rebuild_error
        self._hash_index = hash_index
        self._persistent_cache = SimpleNamespace(
            load_cache=lambda _model_type: SimpleNamespace(raw_data=list(self._raw_data))
        )

    async def get_cached_data(self, force_refresh=False, rebuild_cache=False):
        if rebuild_cache and self._rebuild_error:
            raise self._rebuild_error
        return SimpleNamespace(raw_data=list(self._raw_data))

    async def update_single_model_cache(self, original_path, new_path, metadata):
        for item in self._raw_data:
            if item.get("file_path") == original_path:
                item["file_path"] = new_path
                item["file_name"] = metadata.get("file_name", item.get("file_name", ""))
                if metadata.get("preview_url"):
                    item["preview_url"] = metadata["preview_url"]
                break
        return True


class DummyCivitaiClient:
    def __init__(self, *, success=True, result=None):
        self.base_url = 'https://civitai.red/api/v1'
        self._success = success
        self._result = result if result is not None else {'items': []}

    async def _make_request(self, *_args, **_kwargs):
        return self._success, self._result


@pytest.mark.asyncio
async def test_get_settings_excludes_no_sync_keys():
    """Verify that settings in _NO_SYNC_KEYS are not synced, but others are."""
    settings_service = DummySettings({
        "civitai_api_key": "abc",
        "hash_chunk_size_mb": 10,
        "folder_paths": {"/some/path"},
        "regular_setting": "value",
    })
    handler = SettingsHandler(
        settings_service=settings_service,
        metadata_provider_updater=noop_async,
        downloader_factory=dummy_downloader_factory,
    )

    response = await handler.get_settings(FakeRequest())  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is True
    # Regular settings should be synced
    assert payload["settings"]["regular_setting"] == "value"
    # civitai_api_key is in _NO_SYNC_KEYS; only the boolean flag is returned
    assert payload["settings"].get("civitai_api_key") is None
    assert payload["settings"]["civitai_api_key_set"] is True
    # _NO_SYNC_KEYS should not be synced
    assert "hash_chunk_size_mb" not in payload["settings"]
    assert "folder_paths" not in payload["settings"]


@pytest.mark.asyncio
async def test_update_settings_rejects_missing_example_path(tmp_path):
    settings_service = DummySettings()
    handler = SettingsHandler(
        settings_service=settings_service,
        metadata_provider_updater=noop_async,
        downloader_factory=dummy_downloader_factory,
    )

    missing_path = tmp_path / "does-not-exist"
    request = FakeRequest(json_data={"example_images_path": str(missing_path)})

    response = await handler.update_settings(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is False
    assert "Path does not exist" in payload["error"]


@pytest.mark.asyncio
async def test_update_settings_saves_backup_path_and_creates_folder(tmp_path):
    settings_service = DummySettings()
    handler = SettingsHandler(
        settings_service=settings_service,
        metadata_provider_updater=noop_async,
        downloader_factory=dummy_downloader_factory,
    )
    backup_dir = tmp_path / "custom-backups"

    response = await handler.update_settings(
        FakeRequest(json_data={"backup_path": str(backup_dir)})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload["success"] is True
    assert backup_dir.is_dir()
    assert settings_service.data["backup_path"] == os.path.abspath(str(backup_dir))


@pytest.mark.asyncio
async def test_update_settings_rejects_backup_path_file(tmp_path):
    settings_service = DummySettings()
    handler = SettingsHandler(
        settings_service=settings_service,
        metadata_provider_updater=noop_async,
        downloader_factory=dummy_downloader_factory,
    )
    target_file = tmp_path / "not_a_directory"
    target_file.write_text("blocked", encoding="utf-8")

    response = await handler.update_settings(
        FakeRequest(json_data={"backup_path": str(target_file)})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload["success"] is False
    assert "directory" in payload["error"]
    assert "backup_path" not in settings_service.data


@pytest.mark.asyncio
async def test_doctor_handler_reports_key_cache_and_ui_issues():
    settings_service = DummySettings({"civitai_api_key": ""})
    invalid_entry = {"file_path": "/tmp/missing.safetensors"}

    async def civitai_factory():
        return DummyCivitaiClient()

    async def scanner_factory():
        return DummyDoctorScanner(model_type="lora", raw_data=[invalid_entry])

    handler = DoctorHandler(
        settings_service=settings_service,
        civitai_client_factory=civitai_factory,
        scanner_factories=(("lora", "LoRAs", scanner_factory),),
        app_version_getter=lambda: "1.2.3-server",
    )

    response = await handler.get_doctor_diagnostics(
        FakeRequest(query={"clientVersion": "1.2.2-client"}, method="GET")  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload["success"] is True
    assert payload["summary"]["status"] == "error"
    diagnostic_map = {item["id"]: item for item in payload["diagnostics"]}
    assert diagnostic_map["civitai_api_key"]["status"] == "warning"
    assert diagnostic_map["cache_health"]["status"] == "error"
    assert diagnostic_map["ui_version"]["status"] == "warning"


@pytest.mark.asyncio
async def test_doctor_handler_flags_orphaned_centralized_sidecars(
    monkeypatch: pytest.MonkeyPatch,
):
    async def civitai_factory():
        return DummyCivitaiClient()

    handler = DoctorHandler(
        settings_service=DummySettings({"civitai_api_key": "token"}),
        civitai_client_factory=civitai_factory,
        scanner_factories=(),
    )
    monkeypatch.setattr(misc_handlers, "get_storage_mode", lambda: "centralized")
    monkeypatch.setattr(
        misc_handlers,
        "get_unmatched_sidecar_components",
        lambda: [
            {
                "component": "loras-abc12345",
                "basename": "loras",
                "last_path": "/mnt/old/loras",
            },
            {"component": "loras-def67890", "basename": "loras", "last_path": ""},
        ],
    )

    response = await handler.get_doctor_diagnostics(
        FakeRequest(method="GET")  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)
    item = {entry["id"]: entry for entry in payload["diagnostics"]}[
        "sidecar_mirror_orphans"
    ]

    assert item["status"] == "warning"
    assert "2 sidecar directories" in item["summary"]
    assert any("/mnt/old/loras" in line for line in item["details"])
    assert any("unknown" in line for line in item["details"])


@pytest.mark.asyncio
async def test_doctor_handler_sidecar_check_ok_when_all_linked(
    monkeypatch: pytest.MonkeyPatch,
):
    async def civitai_factory():
        return DummyCivitaiClient()

    handler = DoctorHandler(
        settings_service=DummySettings({"civitai_api_key": "token"}),
        civitai_client_factory=civitai_factory,
        scanner_factories=(),
    )
    monkeypatch.setattr(misc_handlers, "get_storage_mode", lambda: "centralized")
    monkeypatch.setattr(misc_handlers, "get_unmatched_sidecar_components", lambda: [])
    monkeypatch.setattr(
        misc_handlers, "describe_sidecar_root", lambda: {"root": "/sidecars"}
    )

    response = await handler.get_doctor_diagnostics(
        FakeRequest(method="GET")  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)
    item = {entry["id"]: entry for entry in payload["diagnostics"]}[
        "sidecar_mirror_orphans"
    ]

    assert item["status"] == "ok"


@pytest.mark.asyncio
async def test_doctor_handler_sidecar_check_skipped_alongside(
    monkeypatch: pytest.MonkeyPatch,
):
    async def civitai_factory():
        return DummyCivitaiClient()

    handler = DoctorHandler(
        settings_service=DummySettings({"civitai_api_key": "token"}),
        civitai_client_factory=civitai_factory,
        scanner_factories=(),
    )
    monkeypatch.setattr(misc_handlers, "get_storage_mode", lambda: "alongside")

    def _unexpected():
        raise AssertionError("orphan lookup must not run in alongside mode")

    monkeypatch.setattr(
        misc_handlers, "get_unmatched_sidecar_components", _unexpected
    )

    response = await handler.get_doctor_diagnostics(
        FakeRequest(method="GET")  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)
    item = {entry["id"]: entry for entry in payload["diagnostics"]}[
        "sidecar_mirror_orphans"
    ]

    assert item["status"] == "ok"
    assert "alongside" in item["summary"]


@pytest.mark.asyncio
async def test_doctor_handler_reports_environment_in_standalone_mode(monkeypatch):
    monkeypatch.setenv("LORA_MANAGER_STANDALONE", "1")
    handler = DoctorHandler(
        settings_service=DummySettings(),
        scanner_factories=(),
        app_version_getter=lambda: "1.2.8-test",
    )

    response = await handler.get_environment(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is True
    environment = payload["environment"]
    assert environment["app_version"] == "1.2.8-test"
    assert environment["standalone"] is True
    assert environment["comfyui_version"] is None
    assert environment["frontend_version"] is None
    assert environment["python_version"] == platform.python_version()
    assert environment["platform"] == platform.platform()


@pytest.mark.asyncio
async def test_doctor_handler_reports_comfyui_versions_in_plugin_mode(monkeypatch):
    monkeypatch.delenv("LORA_MANAGER_STANDALONE", raising=False)
    monkeypatch.setattr(misc_handlers, "_get_comfyui_version_string", lambda: "0.37.0")
    monkeypatch.setattr(misc_handlers, "_get_frontend_version_string", lambda: "1.53.6")
    handler = DoctorHandler(
        settings_service=DummySettings(),
        scanner_factories=(),
        app_version_getter=lambda: "1.2.8-test",
    )

    response = await handler.get_environment(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    environment = payload["environment"]
    assert environment["standalone"] is False
    assert environment["comfyui_version"] == "0.37.0"
    assert environment["frontend_version"] == "1.53.6"
    assert environment["python_version"] == platform.python_version()


def test_environment_route_is_registered():
    assert any(
        definition.path == "/api/lm/environment"
        and definition.method == "GET"
        and definition.handler_name == "get_environment"
        for definition in MISC_ROUTE_DEFINITIONS
    )


@pytest.mark.asyncio
async def test_doctor_handler_can_repair_cache():
    scanner = DummyDoctorScanner(model_type="lora", raw_data=[])

    async def civitai_factory():
        return DummyCivitaiClient()

    async def scanner_factory():
        return scanner

    handler = DoctorHandler(
        settings_service=DummySettings({"civitai_api_key": "token"}),
        civitai_client_factory=civitai_factory,
        scanner_factories=(("lora", "LoRAs", scanner_factory),),
    )

    response = await handler.repair_doctor_cache(FakeRequest())  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["repaired"] == [{"model_type": "lora", "label": "LoRAs"}]


@pytest.mark.asyncio
async def test_doctor_handler_exports_support_bundle():
    async def civitai_factory():
        return DummyCivitaiClient()

    handler = DoctorHandler(
        settings_service=DummySettings({"civitai_api_key": "secret-key"}),
        civitai_client_factory=civitai_factory,
        scanner_factories=(),
        app_version_getter=lambda: "9.9.9-test",
    )

    response = await handler.export_doctor_bundle(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            json_data={
                "summary": {"status": "warning"},
                "diagnostics": [{"id": "cache_health", "status": "warning"}],
                "frontend_logs": [{"level": "error", "message": "boom"}],
                "client_context": {"app_version": "9.9.8-old"},
            }
        )
    )

    assert response.status == 200
    assert isinstance(response.body, bytes)
    with zipfile.ZipFile(io.BytesIO(response.body), "r") as archive:
        names = set(archive.namelist())
        assert "doctor-report.json" in names
        assert "settings-sanitized.json" in names
        assert "backend-log-source.json" in names
        settings_payload = json.loads(archive.read("settings-sanitized.json").decode("utf-8"))
        assert settings_payload["civitai_api_key"].startswith("secr")


@pytest.mark.asyncio
async def test_doctor_handler_redacts_string_secrets_in_bundle():
    async def civitai_factory():
        return DummyCivitaiClient()

    handler = DoctorHandler(
        settings_service=DummySettings({"civitai_api_key": "secret-key"}),
        civitai_client_factory=civitai_factory,
        scanner_factories=(),
        app_version_getter=lambda: "9.9.9-test",
    )

    response = await handler.export_doctor_bundle(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            json_data={
                "frontend_logs": [
                    {
                        "level": "error",
                        "message": "Authorization: Bearer abcdef123456 token=xyz password=hunter2",
                    }
                ],
            }
        )
    )

    assert response.status == 200
    assert isinstance(response.body, bytes)
    with zipfile.ZipFile(io.BytesIO(response.body), "r") as archive:
        frontend_logs = archive.read("frontend-console.json").decode("utf-8")
        assert "abcdef123456" not in frontend_logs
        assert "hunter2" not in frontend_logs
        assert "Bearer ***" in frontend_logs
        backend_logs = archive.read("backend-logs.txt").decode("utf-8")
        assert "hunter2" not in backend_logs


@pytest.mark.asyncio
async def test_doctor_handler_redacts_json_shaped_string_secrets_in_bundle():
    async def civitai_factory():
        return DummyCivitaiClient()

    handler = DoctorHandler(
        settings_service=DummySettings({"civitai_api_key": "secret-key"}),
        civitai_client_factory=civitai_factory,
        scanner_factories=(),
        app_version_getter=lambda: "9.9.9-test",
    )
    handler._collect_backend_session_logs = lambda: {
        "mode": "standalone",
        "source_method": "standalone_memory",
        "session_started_at": "2026-04-11T10:00:00+00:00",
        "session_id": "session-123",
        "persistent_log_path": None,
        "persistent_log_text": "",
        "session_log_text": '{"token":"abcd1234","authorization":"Bearer qwerty","password":"hunter2"}\n',
        "notes": [],
    }

    response = await handler.export_doctor_bundle(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            json_data={
                "frontend_logs": [
                    {
                        "level": "error",
                        "message": '{"token":"abcd1234","authorization":"Bearer qwerty","password":"hunter2"}',
                    }
                ],
            }
        )
    )

    assert response.status == 200
    assert isinstance(response.body, bytes)
    with zipfile.ZipFile(io.BytesIO(response.body), "r") as archive:
        frontend_logs = archive.read("frontend-console.json").decode("utf-8")
        backend_logs = archive.read("backend-logs.txt").decode("utf-8")

        assert '"token":"abcd1234"' not in frontend_logs
        assert '"password":"hunter2"' not in frontend_logs
        assert 'Bearer qwerty' not in frontend_logs
        assert '\\"token\\":\\"***\\"' in frontend_logs
        assert '\\"password\\":\\"***\\"' in frontend_logs
        assert 'Bearer ***' in frontend_logs

        assert '"token":"abcd1234"' not in backend_logs
        assert '"password":"hunter2"' not in backend_logs
        assert 'Bearer qwerty' not in backend_logs


@pytest.mark.asyncio
async def test_doctor_handler_exports_backend_session_logs_from_helper():
    async def civitai_factory():
        return DummyCivitaiClient()

    handler = DoctorHandler(
        settings_service=DummySettings({"civitai_api_key": "secret-key"}),
        civitai_client_factory=civitai_factory,
        scanner_factories=(),
        app_version_getter=lambda: "9.9.9-test",
    )
    handler._collect_backend_session_logs = lambda: {
        "mode": "standalone",
        "source_method": "standalone_session_file",
        "session_started_at": "2026-04-11T10:00:00+00:00",
        "session_id": "session-123",
        "persistent_log_path": "/tmp/standalone.log",
        "persistent_log_text": "token=abcd1234\n",
        "session_log_text": "Authorization: Bearer supersecret\n",
        "notes": [],
    }

    response = await handler.export_doctor_bundle(FakeRequest(json_data={}))  # pyright: ignore[reportArgumentType]

    assert response.status == 200
    assert isinstance(response.body, bytes)
    with zipfile.ZipFile(io.BytesIO(response.body), "r") as archive:
        backend_logs = archive.read("backend-logs.txt").decode("utf-8")
        backend_source = json.loads(
            archive.read("backend-log-source.json").decode("utf-8")
        )

        assert "supersecret" not in backend_logs
        assert backend_source["source_method"] == "standalone_session_file"
        assert backend_source["session_id"] == "session-123"


def test_collect_comfyui_session_logs_only_uses_matching_current_session_file(tmp_path):
    log_file = tmp_path / "comfyui.log"
    log_file.write_text(
        "** ComfyUI startup time: 2026-04-11 12:00:00.000\n"
        "[2026-04-11 12:00:01.000] file log line\n",
        encoding="utf-8",
    )

    result = _collect_comfyui_session_logs(
        log_entries=[
            {
                "t": "2026-04-11 12:05:00.000",
                "m": "** ComfyUI startup time: 2026-04-11 12:05:00.000\n",
            },
            {"t": "2026-04-11 12:05:01.000", "m": "current session line\n"},
        ],
        log_file_path=str(log_file),
    )

    assert result["persistent_log_text"] == ""
    assert any("does not match" in note for note in result["notes"])


def test_setup_standalone_session_logging_creates_current_session_file(tmp_path):
    reset_standalone_session_logging_for_tests()
    settings_file = tmp_path / "settings.json"
    settings_file.write_text("{}", encoding="utf-8")

    state = setup_standalone_session_logging(str(settings_file))
    logger = logging.getLogger("lora-manager-standalone-test")
    logger.info("standalone current session line")

    assert state.log_file_path is not None
    assert os.path.isfile(state.log_file_path)
    with open(state.log_file_path, "r", encoding="utf-8") as handle:
        payload = handle.read()

    assert "LoRA Manager standalone startup time:" in payload


class DummyBackupService:
    def __init__(self):
        self.restore_calls = []

    async def create_snapshot(self, *, snapshot_type="manual", persist=False):
        return {
            "archive_name": "backup.zip",
            "archive_bytes": b"zip-bytes",
            "manifest": {"snapshot_type": snapshot_type},
        }

    async def restore_snapshot(self, archive_path):
        self.restore_calls.append(archive_path)
        return {"success": True, "restored_files": 3, "snapshot_type": "manual"}

    def get_status(self):
        return {
            "backupDir": "/tmp/backups",
            "enabled": True,
            "retentionCount": 5,
            "snapshotCount": 1,
        }

    def get_available_snapshots(self):
        return [{"name": "backup.zip", "path": "/tmp/backup.zip", "size": 8, "mtime": 1.0, "is_auto": False}]


@pytest.mark.asyncio
async def test_backup_handler_returns_status_and_exports(monkeypatch):
    service = DummyBackupService()

    async def factory():
        return service

    handler = BackupHandler(backup_service_factory=factory)

    status_response = await handler.get_backup_status(FakeRequest())  # pyright: ignore[reportArgumentType]
    status_payload = _json_payload(status_response)
    assert status_payload["success"] is True
    assert status_payload["status"]["backupDir"] == "/tmp/backups"
    assert status_payload["status"]["enabled"] is True
    assert status_payload["snapshots"][0]["name"] == "backup.zip"

    export_response = await handler.export_backup(FakeRequest())  # pyright: ignore[reportArgumentType]
    assert export_response.status == 200
    assert export_response.body == b"zip-bytes"


@pytest.mark.asyncio
async def test_backup_handler_rejects_missing_import_archive():
    service = DummyBackupService()

    async def factory():
        return service

    handler = BackupHandler(backup_service_factory=factory)

    class EmptyRequest:
        content_type = "application/octet-stream"

        async def read(self):
            return b""

    response = await handler.import_backup(EmptyRequest())  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 400
    assert payload["success"] is False


@pytest.mark.asyncio
async def test_open_backup_location_uses_settings_directory(tmp_path, monkeypatch):
    settings_dir = tmp_path / "settings"
    settings_dir.mkdir(parents=True, exist_ok=True)
    settings_file = settings_dir / "settings.json"
    settings_file.write_text("{}", encoding="utf-8")
    backup_dir = settings_dir / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)

    handler = FileSystemHandler(settings_service=SimpleNamespace(settings_file=str(settings_file)))

    calls = []

    def fake_popen(args):
        calls.append(args)
        return MagicMock()

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_docker", lambda: False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_wsl", lambda: False)
    monkeypatch.setenv("DISPLAY", ":0")

    response = await handler.open_backup_location(FakeRequest())  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["path"] == str(backup_dir)
    assert calls == [[_expected_opener(), str(backup_dir)]]


@pytest.mark.asyncio
async def test_open_backup_location_uses_configured_folder(tmp_path, monkeypatch):
    settings_file = tmp_path / "settings.json"
    settings_file.write_text("{}", encoding="utf-8")
    backup_dir = tmp_path / "custom-backups"
    settings = SimpleNamespace(
        settings_file=str(settings_file),
        get=lambda key, default=None: str(backup_dir) if key == "backup_path" else default,
    )
    handler = FileSystemHandler(settings_service=settings)

    calls = []

    def fake_popen(args):
        calls.append(args)
        return MagicMock()

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_docker", lambda: False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_wsl", lambda: False)
    monkeypatch.setenv("DISPLAY", ":0")

    response = await handler.open_backup_location(FakeRequest())  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["path"] == str(backup_dir)
    assert backup_dir.is_dir()
    assert calls == [[_expected_opener(), str(backup_dir)]]


@pytest.mark.asyncio
async def test_open_sidecar_location_opens_configured_root(tmp_path, monkeypatch):
    from py.services.settings_manager import get_settings_manager

    root = tmp_path / "sidecars"
    get_settings_manager().set("sidecar_storage_path", str(root))

    handler = FileSystemHandler(settings_service=SimpleNamespace())

    calls = []

    def fake_popen(args):
        calls.append(args)
        return MagicMock()

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_docker", lambda: False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_wsl", lambda: False)
    monkeypatch.setenv("DISPLAY", ":0")

    response = await handler.open_sidecar_location(FakeRequest())  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["path"] == str(root)
    # Created on demand so the button works before any migration ran.
    assert root.is_dir()
    assert calls == [[_expected_opener(), str(root)]]


@_posix_only("the headless clipboard fallback is the POSIX strategy; Windows always has a shell")
@pytest.mark.asyncio
async def test_open_sidecar_location_headless_returns_clipboard_mode(tmp_path, monkeypatch):
    """Without a GUI session xdg-open cannot work; the handler must hand the
    path to the browser instead of reporting a success that never happened."""
    from py.services.settings_manager import get_settings_manager

    root = tmp_path / "sidecars"
    get_settings_manager().set("sidecar_storage_path", str(root))

    handler = FileSystemHandler(settings_service=SimpleNamespace())

    monkeypatch.delenv("DISPLAY", raising=False)
    monkeypatch.delenv("WAYLAND_DISPLAY", raising=False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_docker", lambda: False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_wsl", lambda: False)

    popen_calls = []
    monkeypatch.setattr(subprocess, "Popen", lambda *args, **kwargs: popen_calls.append(args))

    response = await handler.open_sidecar_location(FakeRequest())  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["mode"] == "clipboard"
    assert payload["path"] == str(root)
    assert popen_calls == []


@pytest.mark.asyncio
async def test_get_settings_includes_resolved_sidecar_root(tmp_path):
    from py.services.settings_manager import get_settings_manager

    root = tmp_path / "sidecars-custom"
    get_settings_manager().set("sidecar_storage_path", str(root))

    handler = SettingsHandler(
        settings_service=DummySettings(),
        metadata_provider_updater=noop_async,
        downloader_factory=dummy_downloader_factory,
    )

    response = await handler.get_settings(FakeRequest())  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is True
    assert payload["settings"]["sidecar_storage_root"] == str(root)
    assert payload["settings"]["sidecar_storage_root_is_default"] is False
    assert payload["settings"]["sidecar_storage_root_in_repo"] is False


@_posix_only("the headless clipboard fallback is the POSIX strategy; Windows always has a shell")
@pytest.mark.asyncio
async def test_open_settings_location_headless_returns_clipboard_mode(tmp_path, monkeypatch):
    """Without a GUI session xdg-open cannot work; the handler must hand the
    path to the browser instead of reporting a success that never happened."""
    settings_file = tmp_path / "settings" / "settings.json"
    settings_file.parent.mkdir(parents=True, exist_ok=True)
    settings_file.write_text("{}", encoding="utf-8")

    handler = FileSystemHandler(settings_service=SimpleNamespace(settings_file=str(settings_file)))

    monkeypatch.delenv("DISPLAY", raising=False)
    monkeypatch.delenv("WAYLAND_DISPLAY", raising=False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_docker", lambda: False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_wsl", lambda: False)

    popen_calls = []
    monkeypatch.setattr(subprocess, "Popen", lambda *args, **kwargs: popen_calls.append(args))

    response = await handler.open_settings_location(FakeRequest())  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["mode"] == "clipboard"
    assert payload["path"] == str(settings_file)
    assert popen_calls == []


@pytest.mark.asyncio
async def test_open_settings_location_with_display_opens_folder(tmp_path, monkeypatch):
    settings_file = tmp_path / "settings" / "settings.json"
    settings_file.parent.mkdir(parents=True, exist_ok=True)
    settings_file.write_text("{}", encoding="utf-8")

    handler = FileSystemHandler(settings_service=SimpleNamespace(settings_file=str(settings_file)))

    monkeypatch.setenv("DISPLAY", ":0")
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_docker", lambda: False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_wsl", lambda: False)

    calls = []

    def fake_popen(args):
        calls.append(args)
        return MagicMock()

    monkeypatch.setattr(subprocess, "Popen", fake_popen)

    response = await handler.open_settings_location(FakeRequest())  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    if os.name == "nt":
        # explorer reveals the file itself, there is no "open the folder" call.
        assert calls == [["explorer", "/select,", str(settings_file)]]
    else:
        assert calls == [[_expected_opener(), str(settings_file.parent)]]


@pytest.mark.asyncio
async def test_open_wildcards_location_creates_and_opens_directory(tmp_path, monkeypatch):
    wildcards_dir = tmp_path / "settings" / "wildcards"

    handler = FileSystemHandler(settings_service=SimpleNamespace(settings_file=str(tmp_path / "settings.json")))

    calls = []

    def fake_popen(args):
        calls.append(args)
        return MagicMock()

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_docker", lambda: False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_wsl", lambda: False)
    monkeypatch.setenv("DISPLAY", ":0")
    monkeypatch.setattr(
        "py.services.wildcard_service.get_wildcards_dir",
        lambda create=False: str(wildcards_dir.mkdir(parents=True, exist_ok=True) or wildcards_dir)
        if create
        else str(wildcards_dir),
    )

    response = await handler.open_wildcards_location(FakeRequest())  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["path"] == str(wildcards_dir)
    assert wildcards_dir.is_dir()
    assert calls == [[_expected_opener(), str(wildcards_dir)]]


@_posix_only("dbus file-manager selection is Linux-only")
@pytest.mark.asyncio
async def test_open_file_location_linux_selects_via_dbus(tmp_path, monkeypatch):
    """On a Linux desktop the handler should ask the freedesktop FileManager1
    DBus service to open the folder with the file selected."""
    model_file = tmp_path / "model.safetensors"
    model_file.write_text("x", encoding="utf-8")

    handler = FileSystemHandler(settings_service=SimpleNamespace())

    monkeypatch.setenv("DISPLAY", ":0")
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_docker", lambda: False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_wsl", lambda: False)

    run_calls = []
    popen_calls = []

    def fake_run(args, **kwargs):
        run_calls.append(args)
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(subprocess, "run", fake_run)
    monkeypatch.setattr(subprocess, "Popen", lambda *args, **kwargs: popen_calls.append(args))

    request = FakeRequest(json_data={"file_path": str(model_file)})
    response = await handler.open_file_location(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert len(run_calls) == 1
    dbus_cmd = run_calls[0]
    assert dbus_cmd[0] == "dbus-send"
    assert any(
        arg.startswith("array:string:file://") and "model.safetensors" in arg
        for arg in dbus_cmd
    )
    assert popen_calls == []


@_posix_only("xdg-open is the Linux opener")
@pytest.mark.asyncio
async def test_open_file_location_linux_falls_back_to_xdg_open(tmp_path, monkeypatch):
    """When the FileManager1 DBus interface is unavailable, fall back to
    opening the containing folder with xdg-open."""
    model_file = tmp_path / "model.safetensors"
    model_file.write_text("x", encoding="utf-8")

    handler = FileSystemHandler(settings_service=SimpleNamespace())

    monkeypatch.setenv("DISPLAY", ":0")
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_docker", lambda: False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_wsl", lambda: False)

    popen_calls = []

    monkeypatch.setattr(
        subprocess, "run", lambda *args, **kwargs: SimpleNamespace(returncode=1)
    )
    monkeypatch.setattr(
        subprocess, "Popen", lambda *args, **kwargs: popen_calls.append(args[0])
    )

    request = FakeRequest(json_data={"file_path": str(model_file)})
    response = await handler.open_file_location(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert popen_calls == [[_expected_opener(), str(tmp_path)]]


@_posix_only("the headless clipboard fallback is the POSIX strategy; Windows always has a shell")
@pytest.mark.asyncio
async def test_open_file_location_headless_returns_clipboard_mode(tmp_path, monkeypatch):
    """Without a GUI session there is no file manager to open; the handler
    must hand the path to the browser instead of failing silently."""
    model_file = tmp_path / "model.safetensors"
    model_file.write_text("x", encoding="utf-8")

    handler = FileSystemHandler(settings_service=SimpleNamespace())

    monkeypatch.delenv("DISPLAY", raising=False)
    monkeypatch.delenv("WAYLAND_DISPLAY", raising=False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_docker", lambda: False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_wsl", lambda: False)

    popen_calls = []
    run_calls = []
    monkeypatch.setattr(subprocess, "Popen", lambda *args, **kwargs: popen_calls.append(args))
    monkeypatch.setattr(subprocess, "run", lambda *args, **kwargs: run_calls.append(args))

    request = FakeRequest(json_data={"file_path": str(model_file)})
    response = await handler.open_file_location(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["mode"] == "clipboard"
    assert payload["path"] == str(model_file)
    assert popen_calls == []
    assert run_calls == []


def _patch_linux_desktop(monkeypatch):
    monkeypatch.setenv("DISPLAY", ":0")
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_docker", lambda: False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_wsl", lambda: False)


@_posix_only("file-manager reveal via dbus is Linux-only")
@pytest.mark.asyncio
async def test_open_model_sidecar_location_reveals_metadata_file(tmp_path, monkeypatch):
    """Centralized mode: the resolved .metadata.json is revealed selected,
    even though it lives in the mirror tree rather than next to the model."""
    model_file = tmp_path / "model.safetensors"
    model_file.write_text("x", encoding="utf-8")
    metadata_file = tmp_path / "mirror" / "model.metadata.json"
    metadata_file.parent.mkdir(parents=True)
    metadata_file.write_text("{}", encoding="utf-8")

    handler = FileSystemHandler(settings_service=SimpleNamespace())
    _patch_linux_desktop(monkeypatch)
    monkeypatch.setattr(
        "py.routes.handlers.misc_handlers.get_metadata_path",
        lambda path: str(metadata_file),
    )

    run_calls = []
    popen_calls = []
    monkeypatch.setattr(
        subprocess, "run", lambda *args, **kwargs: run_calls.append(args[0]) or SimpleNamespace(returncode=0)
    )
    monkeypatch.setattr(subprocess, "Popen", lambda *args, **kwargs: popen_calls.append(args))

    request = FakeRequest(json_data={"file_path": str(model_file)})
    response = await handler.open_model_sidecar_location(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["path"] == str(metadata_file)
    assert len(run_calls) == 1
    assert any("model.metadata.json" in arg for arg in run_calls[0])
    assert popen_calls == []


@pytest.mark.asyncio
async def test_open_model_sidecar_location_falls_back_to_sidecar_dir(tmp_path, monkeypatch):
    """When the sidecar has not been written yet, open the sidecar directory
    itself instead of reporting an error."""
    model_file = tmp_path / "model.safetensors"
    model_file.write_text("x", encoding="utf-8")
    sidecar_dir = tmp_path / "mirror"
    sidecar_dir.mkdir()

    handler = FileSystemHandler(settings_service=SimpleNamespace())
    _patch_linux_desktop(monkeypatch)
    monkeypatch.setattr(
        "py.routes.handlers.misc_handlers.get_metadata_path",
        lambda path: str(sidecar_dir / "model.metadata.json"),
    )
    monkeypatch.setattr(
        "py.routes.handlers.misc_handlers.get_sidecar_dir",
        lambda path: str(sidecar_dir),
    )

    popen_calls = []
    monkeypatch.setattr(
        subprocess, "Popen", lambda *args, **kwargs: popen_calls.append(args[0])
    )

    request = FakeRequest(json_data={"file_path": str(model_file)})
    response = await handler.open_model_sidecar_location(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["path"] == str(sidecar_dir)
    assert popen_calls == [[_expected_opener(), str(sidecar_dir)]]


@pytest.mark.asyncio
async def test_open_model_sidecar_location_missing_sidecar_returns_404(tmp_path, monkeypatch):
    model_file = tmp_path / "model.safetensors"
    model_file.write_text("x", encoding="utf-8")
    missing_dir = tmp_path / "missing"

    handler = FileSystemHandler(settings_service=SimpleNamespace())
    monkeypatch.setattr(
        "py.routes.handlers.misc_handlers.get_metadata_path",
        lambda path: str(missing_dir / "model.metadata.json"),
    )
    monkeypatch.setattr(
        "py.routes.handlers.misc_handlers.get_sidecar_dir",
        lambda path: str(missing_dir),
    )

    request = FakeRequest(json_data={"file_path": str(model_file)})
    response = await handler.open_model_sidecar_location(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 404
    assert payload["success"] is False


@_posix_only("the headless clipboard fallback is the POSIX strategy; Windows always has a shell")
@pytest.mark.asyncio
async def test_open_model_sidecar_location_headless_returns_clipboard_mode(tmp_path, monkeypatch):
    model_file = tmp_path / "model.safetensors"
    model_file.write_text("x", encoding="utf-8")
    metadata_file = tmp_path / "mirror" / "model.metadata.json"
    metadata_file.parent.mkdir(parents=True)
    metadata_file.write_text("{}", encoding="utf-8")

    handler = FileSystemHandler(settings_service=SimpleNamespace())
    monkeypatch.delenv("DISPLAY", raising=False)
    monkeypatch.delenv("WAYLAND_DISPLAY", raising=False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_docker", lambda: False)
    monkeypatch.setattr("py.routes.handlers.misc_handlers._is_wsl", lambda: False)
    monkeypatch.setattr(
        "py.routes.handlers.misc_handlers.get_metadata_path",
        lambda path: str(metadata_file),
    )

    popen_calls = []
    monkeypatch.setattr(subprocess, "Popen", lambda *args, **kwargs: popen_calls.append(args))

    request = FakeRequest(json_data={"file_path": str(model_file)})
    response = await handler.open_model_sidecar_location(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["mode"] == "clipboard"
    assert payload["path"] == str(metadata_file)
    assert popen_calls == []


@pytest.mark.asyncio
async def test_open_model_sidecar_location_validates_input(tmp_path):
    handler = FileSystemHandler(settings_service=SimpleNamespace())

    response = await handler.open_model_sidecar_location(FakeRequest())  # pyright: ignore[reportArgumentType]
    assert response.status == 400

    request = FakeRequest(json_data={"file_path": str(tmp_path / "missing.safetensors")})
    response = await handler.open_model_sidecar_location(request)  # pyright: ignore[reportArgumentType]
    assert response.status == 404


class RecordingRouter:
    def __init__(self):
        self.calls = []

    def add_get(self, path, handler):
        self.calls.append(("GET", path, handler))

    def add_post(self, path, handler):
        self.calls.append(("POST", path, handler))

    def add_put(self, path, handler):
        self.calls.append(("PUT", path, handler))

    def add_delete(self, path, handler):
        self.calls.append(("DELETE", path, handler))


def test_misc_route_registrar_registers_all_routes():
    app = SimpleNamespace(router=RecordingRouter())
    registrar = MiscRouteRegistrar(app)  # pyright: ignore[reportArgumentType]

    async def dummy_handler(_request):
        return web.Response()

    handler_mapping = {
        definition.handler_name: dummy_handler for definition in MISC_ROUTE_DEFINITIONS
    }
    registrar.register_routes(handler_mapping)

    registered = {(method, path) for method, path, _ in app.router.calls}
    expected = {
        (definition.method, definition.path) for definition in MISC_ROUTE_DEFINITIONS
    }

    assert registered == expected


class FakePromptServer:
    sent = []

    class Instance:
        sockets: dict[str, Any] = {}

        def send_sync(self, event, payload, sid=None):
            FakePromptServer.sent.append((event, payload))

    instance = Instance()


@pytest.mark.asyncio
async def test_register_nodes_requires_graph_id():
    node_registry = NodeRegistry()
    handler = NodeRegistryHandler(
        node_registry=node_registry,
        prompt_server=FakePromptServer,  # pyright: ignore[reportArgumentType]
        standalone_mode=False,
    )

    request = FakeRequest(
        json_data={
            "nodes": [{"node_id": 1}],
            "client_id": "test-client-1",
        }
    )
    response = await handler.register_nodes(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 400
    assert payload["success"] is False
    assert "graph_id" in payload["error"]


@pytest.mark.asyncio
async def test_register_nodes_stores_graph_identifier():
    node_registry = NodeRegistry()
    handler = NodeRegistryHandler(
        node_registry=node_registry,
        prompt_server=FakePromptServer,  # pyright: ignore[reportArgumentType]
        standalone_mode=False,
    )

    request = FakeRequest(
        json_data={
            "nodes": [
                {
                    "node_id": 7,
                    "graph_id": "graph-123",
                    "graph_name": "Character Subgraph",
                    "type": "Lora Loader (LoraManager)",
                    "title": "Loader",
                }
            ],
            "client_id": "test-client-1",
        }
    )

    response = await handler.register_nodes(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is True

    registry = await node_registry.get_merged_registry()
    assert registry["node_count"] == 1
    stored_node = next(iter(registry["nodes"].values()))
    assert stored_node["graph_id"] == "graph-123"
    assert stored_node["unique_id"] == "graph-123:7"
    assert stored_node["graph_name"] == "Character Subgraph"


@pytest.mark.asyncio
async def test_register_nodes_defaults_graph_name_to_none():
    node_registry = NodeRegistry()
    handler = NodeRegistryHandler(
        node_registry=node_registry,
        prompt_server=FakePromptServer,  # pyright: ignore[reportArgumentType]
        standalone_mode=False,
    )

    request = FakeRequest(
        json_data={
            "nodes": [
                {
                    "node_id": 8,
                    "graph_id": "root",
                    "type": "Lora Loader (LoraManager)",
                    "title": "Root Loader",
                }
            ],
            "client_id": "test-client-1",
        }
    )

    response = await handler.register_nodes(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is True

    registry = await node_registry.get_merged_registry()
    stored_node = next(iter(registry["nodes"].values()))
    assert stored_node["graph_name"] is None


@pytest.mark.asyncio
async def test_register_nodes_passes_through_exclude_send():
    node_registry = NodeRegistry()
    handler = NodeRegistryHandler(
        node_registry=node_registry,
        prompt_server=FakePromptServer,  # pyright: ignore[reportArgumentType]
        standalone_mode=False,
    )

    request = FakeRequest(
        json_data={
            "nodes": [
                {
                    "node_id": 10,
                    "graph_id": "root",
                    "type": "CLIPTextEncode",
                    "title": "Excluded Encoder",
                    "exclude_send": True,
                },
                {
                    "node_id": 11,
                    "graph_id": "root",
                    "type": "CLIPTextEncode",
                    "title": "Normal Encoder",
                },
            ],
            "client_id": "test-client-1",
        }
    )

    response = await handler.register_nodes(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is True

    registry = await node_registry.get_merged_registry()
    nodes = registry["nodes"]
    assert nodes["root:10"]["exclude_send"] is True
    assert nodes["root:11"]["exclude_send"] is False


@pytest.mark.asyncio
async def test_register_nodes_includes_capabilities():
    node_registry = NodeRegistry()
    handler = NodeRegistryHandler(
        node_registry=node_registry,
        prompt_server=FakePromptServer,  # pyright: ignore[reportArgumentType]
        standalone_mode=False,
    )

    request = FakeRequest(
        json_data={
            "nodes": [
                {
                    "node_id": 9,
                    "graph_id": "root",
                    "type": "CheckpointLoaderSimple",
                    "title": "Checkpoint Loader",
                    "capabilities": {
                        "supports_lora": False,
                        "widget_names": ["ckpt_name", "", 42],
                    },
                }
            ],
            "client_id": "test-client-1",
        }
    )

    response = await handler.register_nodes(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is True

    registry = await node_registry.get_merged_registry()
    stored_node = next(iter(registry["nodes"].values()))
    assert stored_node["capabilities"] == {
        "supports_lora": False,
        "widget_names": ["ckpt_name"],
    }
    assert stored_node["widget_names"] == ["ckpt_name"]


@pytest.mark.asyncio
async def test_register_nodes_accepts_compound_node_ids():
    """Subgraph nodes from expanded group nodes have compound IDs like '252:0'."""
    node_registry = NodeRegistry()
    handler = NodeRegistryHandler(
        node_registry=node_registry,
        prompt_server=FakePromptServer,  # pyright: ignore[reportArgumentType]
        standalone_mode=False,
    )

    request = FakeRequest(
        json_data={
            "nodes": [
                {
                    "node_id": "252:0",
                    "graph_id": "252",
                    "type": "CheckpointLoaderSimple",
                    "title": "Checkpoint Loader (subgraph)",
                },
                {
                    "node_id": "252:1",
                    "graph_id": "252",
                    "type": "CLIPLoader",
                    "title": "CLIP Loader (subgraph)",
                },
            ],
            "client_id": "test-client-1",
        }
    )

    response = await handler.register_nodes(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert "2 nodes registered" in payload["message"]

    registry = await node_registry.get_merged_registry()
    assert registry["node_count"] == 2

    nodes_map = registry["nodes"]
    assert "252:0" in nodes_map
    assert "252:1" in nodes_map
    assert nodes_map["252:0"]["id"] == 0
    assert nodes_map["252:0"]["graph_id"] == "252"
    assert nodes_map["252:1"]["id"] == 1


@pytest.mark.asyncio
async def test_update_node_widget_sends_payload():
    send_calls: list[tuple[str, dict[str, Any]]] = []

    class RecordingPromptServer:
        class Instance:
            sockets: dict[str, Any] = {}

            def send_sync(self, event, payload, sid=None):
                send_calls.append((event, payload))

        instance = Instance()

    handler = NodeRegistryHandler(
        node_registry=NodeRegistry(),
        prompt_server=RecordingPromptServer,  # pyright: ignore[reportArgumentType]
        standalone_mode=False,
    )

    request = FakeRequest(
        json_data={
            "widget_name": "ckpt_name",
            "value": "models/checkpoints/model.ckpt",
            "node_ids": [{"node_id": 12, "graph_id": "root"}],
        }
    )

    response = await handler.update_node_widget(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert send_calls == [
        (
            "lm_widget_update",
            {
                "id": 12,
                "widget_name": "ckpt_name",
                "value": "models/checkpoints/model.ckpt",
                "graph_id": "root",
                "mode": "replace",
            },
        )
    ]


@pytest.mark.asyncio
async def test_update_lora_code_includes_graph_identifier():
    send_calls: list[tuple[str, dict[str, Any]]] = []

    class RecordingPromptServer:
        class Instance:
            sockets: dict[str, Any] = {}

            def send_sync(self, event, payload, sid=None):
                send_calls.append((event, payload))

        instance = Instance()

    handler = LoraCodeHandler(RecordingPromptServer)  # pyright: ignore[reportArgumentType]

    request = FakeRequest(
        json_data={
            "node_ids": [{"node_id": 3, "graph_id": "graph-A"}],
            "lora_code": "<lora>",
            "mode": "replace",
        }
    )

    response = await handler.update_lora_code(request)  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is True
    assert payload["results"] == [
        {"node_id": 3, "graph_id": "graph-A", "success": True}
    ]
    assert send_calls == [
        (
            "lora_code_update",
            {"id": 3, "graph_id": "graph-A", "lora_code": "<lora>", "mode": "replace"},
        )
    ]


class FakeScanner:
    async def check_model_version_exists(self, _version_id):
        return False

    async def get_model_versions_by_id(self, _model_id):
        return []


async def fake_scanner_factory():
    return FakeScanner()


class RecordingVersionScanner:
    def __init__(self, versions):
        self._versions = versions
        self.version_calls: list[int] = []

    async def check_model_version_exists(self, _version_id):
        return False

    async def get_model_versions_by_id(self, model_id):
        self.version_calls.append(model_id)
        return self._versions


class FakeExistenceScanner:
    def __init__(self, existing=None):
        self._existing = set(existing or [])

    async def check_model_version_exists(self, version_id):
        return version_id in self._existing

    async def get_model_versions_by_id(self, _model_id):
        return []


class FakeVersionFilesCache:
    """Cache stub exposing the multi-valued version->files index (#1058)."""

    def __init__(self, entries):
        self._entries = entries

    def get_files_by_version_id(self, _version_id):
        return list(self._entries)


class FakeDownloadedFilesScanner:
    """Scanner stub with one known version and per-file cache entries."""

    def __init__(self, version_id, entries):
        self._version_id = version_id
        self._cache = FakeVersionFilesCache(entries)

    async def check_model_version_exists(self, version_id):
        return version_id == self._version_id

    async def get_model_versions_by_id(self, _model_id):
        return []

    async def get_cached_data(self):
        return self._cache


class FakeMetadataProvider:
    async def get_model_versions(self, _model_id):
        return {"modelVersions": [], "name": "", "type": "lora"}

    async def get_user_models(self, _username, cursor=None):
        return {"items": [], "nextCursor": None}

    async def get_creator_model_count(self, _username):
        return None


class FakeUserModelsProvider(FakeMetadataProvider):
    def __init__(self, models, next_cursor=None, estimated_total=None):
        self.models = models
        self.next_cursor = next_cursor
        self.estimated_total = estimated_total
        self.received_usernames: list[str] = []
        self.received_cursors: list[Any] = []

    async def get_user_models(self, username, cursor=None):
        self.received_usernames.append(username)
        self.received_cursors.append(cursor)
        return {"items": self.models, "nextCursor": self.next_cursor}

    async def get_creator_model_count(self, _username):
        return self.estimated_total


async def fake_metadata_provider_factory() -> Any:
    return FakeMetadataProvider()


class FakeMetadataArchiveManager:
    async def download_and_extract_database(self, _callback):
        return True

    async def remove_database(self):
        return True

    def is_database_available(self):
        return False

    def get_database_path(self):
        return None


async def fake_metadata_archive_manager_factory():
    return FakeMetadataArchiveManager()


class FakeDownloadHistoryService:
    def __init__(self, downloaded_by_type=None):
        self.downloaded_by_type = downloaded_by_type or {}
        self.marked_downloaded: list[tuple[Any, ...]] = []
        self.marked_not_downloaded: list[tuple[Any, ...]] = []

    async def has_been_downloaded(self, model_type, version_id):
        return version_id in self.downloaded_by_type.get(model_type, set())

    async def get_downloaded_version_ids(self, model_type, model_id):
        entries = self.downloaded_by_type.get(model_type, {})
        if isinstance(entries, dict):
            return sorted(entries.get(model_id, set()))
        return []

    async def get_downloaded_version_ids_bulk(self, model_type, model_ids):
        entries = self.downloaded_by_type.get(model_type, {})
        if not isinstance(entries, dict):
            return {}
        return {
            model_id: set(entries.get(model_id, set()))
            for model_id in model_ids
            if model_id in entries
        }

    async def mark_downloaded(
        self, model_type, version_id, *, model_id=None, source="manual", file_path=None
    ):
        self.marked_downloaded.append(
            (model_type, version_id, model_id, source, file_path)
        )

    async def mark_as_deleted(self, model_type, version_id):
        self.marked_not_downloaded.append((model_type, version_id))


async def fake_download_history_service_factory():
    return FakeDownloadHistoryService()


class RecordingRegistrar:
    def __init__(self, _app):
        self.registered_mapping = None

    def register_routes(self, mapping):
        self.registered_mapping = mapping


@pytest.mark.asyncio
async def test_misc_routes_bind_produces_expected_handlers():
    service_registry_adapter = ServiceRegistryAdapter(
        get_lora_scanner=fake_scanner_factory,
        get_checkpoint_scanner=fake_scanner_factory,
        get_embedding_scanner=fake_scanner_factory,
        get_downloaded_version_history_service=fake_download_history_service_factory,
    )

    recorded_registrars = []

    def registrar_factory(app):
        registrar = RecordingRegistrar(app)
        recorded_registrars.append(registrar)
        return registrar

    controller = MiscRoutes(
        settings_service=DummySettings(),
        usage_stats_factory=lambda: SimpleNamespace(  # pyright: ignore[reportArgumentType]
            process_execution=noop_async, get_stats=noop_async
        ),
        prompt_server=FakePromptServer,  # pyright: ignore[reportArgumentType]
        service_registry_adapter=service_registry_adapter,
        metadata_provider_factory=fake_metadata_provider_factory,
        metadata_archive_manager_factory=fake_metadata_archive_manager_factory,
        metadata_provider_updater=noop_async,
        downloader_factory=dummy_downloader_factory,
        registrar_factory=registrar_factory,  # pyright: ignore[reportArgumentType]
    )

    app = SimpleNamespace(router=RecordingRouter())
    controller.bind(app)  # pyright: ignore[reportArgumentType]

    assert recorded_registrars, "Expected registrar to be created"
    mapping = recorded_registrars[0].registered_mapping
    assert mapping is not None

    expected_names = {definition.handler_name for definition in MISC_ROUTE_DEFINITIONS}
    assert set(mapping.keys()) == expected_names


@pytest.mark.asyncio
async def test_get_civitai_user_models_marks_library_versions():
    models = [
        {
            "id": 1,
            "name": "Model A",
            "type": "LORA",
            "tags": ["style"],
            "modelVersions": [
                {
                    "id": 100,
                    "name": "v1",
                    "baseModel": "Flux.1",
                    "images": [{"url": "http://example.com/a1.jpg"}],
                },
                {
                    "id": 101,
                    "name": "v2",
                    "baseModel": "Flux.1",
                    "images": [{"url": "http://example.com/a2.jpg"}],
                },
            ],
        },
        {
            "id": 2,
            "name": "Embedding",
            "type": "TextualInversion",
            "tags": ["embedding"],
            "modelVersions": [
                {
                    "id": 200,
                    "name": "v1",
                    "baseModel": None,
                    "images": [{"url": "http://example.com/e1.jpg"}],
                },
                {
                    "id": 202,
                    "name": "v2",
                    "baseModel": None,
                },
            ],
        },
        {
            "id": 3,
            "name": "Checkpoint",
            "type": "Checkpoint",
            "tags": ["checkpoint"],
            "modelVersions": [
                {
                    "id": 300,
                    "name": "v1",
                    "baseModel": "SDXL",
                    "images": [],
                }
            ],
        },
        {
            "id": 4,
            "name": "VAE Model",
            "type": "VAE",
            "modelVersions": [
                {
                    "id": 400,
                    "name": "v1",
                }
            ],
        },
        {
            "id": 5,
            "name": "Unsupported",
            "type": "Wildcard",
            "modelVersions": [
                {
                    "id": 500,
                    "name": "v1",
                }
            ],
        },
    ]

    provider = FakeUserModelsProvider(models)

    async def provider_factory() -> Any:
        return provider

    lora_scanner = FakeExistenceScanner({101})
    checkpoint_scanner = FakeExistenceScanner()
    embedding_scanner = FakeExistenceScanner({202})
    other_scanner = FakeExistenceScanner({400})

    async def lora_factory():
        return lora_scanner

    async def checkpoint_factory():
        return checkpoint_scanner

    async def embedding_factory():
        return embedding_scanner

    async def other_factory():
        return other_scanner

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=lora_factory,
            get_checkpoint_scanner=checkpoint_factory,
            get_embedding_scanner=embedding_factory,
            get_other_scanner=other_factory,
            get_downloaded_version_history_service=lambda: fake_download_history_service_factory(),
        ),
        metadata_provider_factory=provider_factory,
    )

    response = await handler.get_civitai_user_models(
        FakeRequest(query={"username": "pixel"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload["success"] is True
    assert payload["username"] == "pixel"
    assert payload["versions"] == [
        {
            "modelId": 1,
            "versionId": 100,
            "modelName": "Model A",
            "versionName": "v1",
            "type": "LORA",
            "tags": ["style"],
            "baseModel": "Flux.1",
            "thumbnailUrl": "http://example.com/a1.jpg",
            "inLibrary": False,
            "hasBeenDownloaded": False,
        },
        {
            "modelId": 1,
            "versionId": 101,
            "modelName": "Model A",
            "versionName": "v2",
            "type": "LORA",
            "tags": ["style"],
            "baseModel": "Flux.1",
            "thumbnailUrl": "http://example.com/a2.jpg",
            "inLibrary": True,
            "hasBeenDownloaded": False,
        },
        {
            "modelId": 2,
            "versionId": 200,
            "modelName": "Embedding",
            "versionName": "v1",
            "type": "TextualInversion",
            "tags": ["embedding"],
            "baseModel": None,
            "thumbnailUrl": "http://example.com/e1.jpg",
            "inLibrary": False,
            "hasBeenDownloaded": False,
        },
        {
            "modelId": 2,
            "versionId": 202,
            "modelName": "Embedding",
            "versionName": "v2",
            "type": "TextualInversion",
            "tags": ["embedding"],
            "baseModel": None,
            "thumbnailUrl": None,
            "inLibrary": True,
            "hasBeenDownloaded": False,
        },
        {
            "modelId": 3,
            "versionId": 300,
            "modelName": "Checkpoint",
            "versionName": "v1",
            "type": "Checkpoint",
            "tags": ["checkpoint"],
            "baseModel": "SDXL",
            "thumbnailUrl": None,
            "inLibrary": False,
            "hasBeenDownloaded": False,
        },
        {
            "modelId": 4,
            "versionId": 400,
            "modelName": "VAE Model",
            "versionName": "v1",
            "type": "VAE",
            "tags": [],
            "baseModel": None,
            "thumbnailUrl": None,
            "inLibrary": True,
            "hasBeenDownloaded": False,
        },
    ]

    assert provider.received_usernames == ["pixel"]


@pytest.mark.asyncio
async def test_get_civitai_user_models_rewrites_civitai_previews():
    image_url = "https://image.civitai.com/container/example/original=true/sample.jpeg"
    video_url = "https://image.civitai.com/container/example/original=true/sample.mp4"

    models = [
        {
            "id": 1,
            "name": "Model A",
            "type": "LORA",
            "tags": ["style"],
            "modelVersions": [
                {
                    "id": 100,
                    "name": "preview-image",
                    "baseModel": "Flux.1",
                    "images": [
                        {"url": image_url, "type": "image"},
                    ],
                },
                {
                    "id": 101,
                    "name": "preview-video",
                    "baseModel": "Flux.1",
                    "images": [
                        {"url": video_url, "type": "video"},
                    ],
                },
            ],
        },
    ]

    provider = FakeUserModelsProvider(models)

    async def provider_factory() -> Any:
        return provider

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=provider_factory,
    )

    response = await handler.get_civitai_user_models(
        FakeRequest(query={"username": "pixel"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload["success"] is True
    previews_by_version = {
        item["versionId"]: item["thumbnailUrl"] for item in payload["versions"]
    }
    assert (
        previews_by_version[100]
        == "https://image.civitai.com/container/example/width=450,optimized=true/sample.jpeg"
    )
    assert (
        previews_by_version[101]
        == "https://image.civitai.com/container/example/transcode=true,width=450,optimized=true/sample.mp4"
    )


@pytest.mark.asyncio
async def test_get_civitai_user_models_requires_username():
    provider = FakeUserModelsProvider([])

    async def provider_factory() -> Any:
        return provider

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=provider_factory,
    )

    response = await handler.get_civitai_user_models(FakeRequest())  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 400
    assert payload["success"] is False
    assert "username" in payload["error"].lower()


@pytest.mark.asyncio
async def test_get_civitai_user_models_returns_pagination_fields():
    models = [
        {
            "id": 1,
            "name": "Model A",
            "type": "LORA",
            "tags": [],
            "modelVersions": [
                {"id": 100, "name": "v1", "images": [{"url": "http://example.com/a.jpg"}]},
            ],
        },
        {
            "id": 2,
            "name": "Unsupported",
            "type": "Wildcard",
            "modelVersions": [{"id": 200, "name": "v1"}],
        },
    ]

    provider = FakeUserModelsProvider(models, next_cursor="cursor-token", estimated_total=2140)

    async def provider_factory() -> Any:
        return provider

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=provider_factory,
    )

    response = await handler.get_civitai_user_models(
        FakeRequest(query={"username": "pixel"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    # modelCount only counts models surviving the type filter
    assert payload["modelCount"] == 1
    assert payload["nextCursor"] == "cursor-token"
    assert payload["hasMore"] is True
    # first page includes the estimated total
    assert payload["estimatedTotal"] == 2140
    assert provider.received_cursors == [None]


@pytest.mark.asyncio
async def test_get_civitai_user_models_passes_cursor_and_omits_estimate():
    provider = FakeUserModelsProvider([], next_cursor=None, estimated_total=999)

    async def provider_factory() -> Any:
        return provider

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=provider_factory,
    )

    response = await handler.get_civitai_user_models(
        FakeRequest(query={"username": "pixel", "cursor": "opaque-token"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["nextCursor"] is None
    assert payload["hasMore"] is False
    # cursor requests must not include the estimated total
    assert payload["estimatedTotal"] is None
    assert provider.received_cursors == ["opaque-token"]


def test_ensure_handler_mapping_caches_result():
    call_records = []

    class RecordingHandlerSet:
        def __init__(self, **handlers):
            call_records.append(handlers)
            self._handlers = handlers

        def to_route_mapping(self):
            return {"health_check": self._handlers["health"].health_check}

    controller = MiscRoutes(
        settings_service=DummySettings(),
        usage_stats_factory=lambda: SimpleNamespace(  # pyright: ignore[reportArgumentType]
            process_execution=noop_async, get_stats=noop_async
        ),
        prompt_server=FakePromptServer,  # pyright: ignore[reportArgumentType]
        service_registry_adapter=ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
        metadata_archive_manager_factory=fake_metadata_archive_manager_factory,
        metadata_provider_updater=noop_async,
        downloader_factory=dummy_downloader_factory,
        handler_set_factory=RecordingHandlerSet,  # pyright: ignore[reportArgumentType]
    )

    first_mapping = controller._ensure_handler_mapping()
    second_mapping = controller._ensure_handler_mapping()

    assert first_mapping is second_mapping, (
        "Expected cached handler mapping to be reused"
    )
    assert len(call_records) == 1, "Handler set factory should only be invoked once"


@pytest.mark.asyncio
async def test_check_model_exists_returns_local_versions():
    versions = [
        {"versionId": 11, "name": "v1", "fileName": "model-one"},
        {"versionId": 12, "name": "v2", "fileName": "model-two"},
    ]

    lora_scanner = RecordingVersionScanner(versions)
    checkpoint_scanner = RecordingVersionScanner([])
    embedding_scanner = RecordingVersionScanner([])

    async def lora_factory():
        return lora_scanner

    async def checkpoint_factory():
        return checkpoint_scanner

    async def embedding_factory():
        return embedding_scanner

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=lora_factory,
            get_checkpoint_scanner=checkpoint_factory,
            get_embedding_scanner=embedding_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_model_exists(FakeRequest(query={"modelId": "5"}))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is True
    assert payload["modelType"] == "lora"
    assert payload["versions"] == [
        {"versionId": 11, "name": "v1", "fileName": "model-one", "hasBeenDownloaded": True},
        {"versionId": 12, "name": "v2", "fileName": "model-two", "hasBeenDownloaded": True},
    ]
    assert lora_scanner.version_calls == [5]


@pytest.mark.asyncio
async def test_check_model_exists_model_id_only_does_not_call_metadata_provider():
    async def metadata_provider_factory() -> Any:
        raise AssertionError("metadata provider should not be called for modelId-only checks")

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=metadata_provider_factory,
    )

    response = await handler.check_model_exists(FakeRequest(query={"modelId": "5"}))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload == {
        "success": True,
        "modelType": None,
        "versions": [],
        "downloadedVersionIds": [],
    }


@pytest.mark.asyncio
async def test_check_model_exists_returns_download_history_when_file_missing():
    history_service = FakeDownloadHistoryService({"checkpoint": {999}})

    async def history_factory():
        return history_service

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=history_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_model_exists(
        FakeRequest(query={"modelId": "5", "modelVersionId": "999"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload == {
        "success": True,
        "exists": False,
        "modelType": "checkpoint",
        "hasBeenDownloaded": True,
        "downloadedFiles": [],
    }


@pytest.mark.asyncio
async def test_check_model_exists_returns_downloaded_files():
    """The version branch exposes per-file downloaded state (#1058)."""
    civitai_payload = {
        "id": 100,
        "files": [
            {
                "id": 1001,
                "name": "model-fp16.safetensors",
                "hashes": {"SHA256": "A" * 64},
            },
            {
                "id": 1002,
                "name": "model-fp32.safetensors",
                "hashes": {"SHA256": "B" * 64},
            },
        ],
    }
    entries = [
        {
            "file_name": "model-fp16",
            "file_path": "/models/loras/model-fp16.safetensors",
            "sha256": "a" * 64,
            "civitai": civitai_payload,
        },
        {
            # Legacy entry without a hash: matched by extension-less name (D2)
            "file_name": "model-fp32",
            "file_path": "/models/loras/model-fp32.safetensors",
            "sha256": "",
            "civitai": civitai_payload,
        },
    ]
    lora_scanner = FakeDownloadedFilesScanner(100, entries)

    async def lora_factory():
        return lora_scanner

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=lora_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_model_exists(
        FakeRequest(query={"modelId": "5", "modelVersionId": "100"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload == {
        "success": True,
        "exists": True,
        "modelType": "lora",
        "hasBeenDownloaded": False,
        "downloadedFiles": [
            {
                "fileId": 1001,
                "fileName": "model-fp16.safetensors",
                "filePath": "/models/loras/model-fp16.safetensors",
            },
            {
                "fileId": 1002,
                "fileName": "model-fp32.safetensors",
                "filePath": "/models/loras/model-fp32.safetensors",
            },
        ],
    }


@pytest.mark.asyncio
async def test_check_model_exists_downloaded_files_without_remote_metadata():
    """Unmatchable local files are still reported with fileId None (#1058)."""
    entries = [
        {
            "file_name": "renamed-model",
            "file_path": "/models/loras/renamed-model.safetensors",
            "sha256": "c" * 64,
            "civitai": {"id": 100},  # no remote files list cached
        },
    ]
    lora_scanner = FakeDownloadedFilesScanner(100, entries)

    async def lora_factory():
        return lora_scanner

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=lora_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_model_exists(
        FakeRequest(query={"modelId": "5", "modelVersionId": "100"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload["success"] is True
    assert payload["exists"] is True
    assert payload["downloadedFiles"] == [
        {
            "fileId": None,
            "fileName": "renamed-model",
            "filePath": "/models/loras/renamed-model.safetensors",
        }
    ]


@pytest.mark.asyncio
async def test_model_version_download_status_endpoints():
    history_service = FakeDownloadHistoryService({"lora": {123}})

    async def history_factory():
        return history_service

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=history_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    get_response = await handler.get_model_version_download_status(
        FakeRequest(query={"modelType": "lora", "modelVersionId": "123"})  # pyright: ignore[reportArgumentType]
    )
    get_payload = _json_payload(get_response)
    assert get_payload == {
        "success": True,
        "modelType": "lora",
        "modelVersionId": 123,
        "hasBeenDownloaded": True,
    }

    set_response = await handler.set_model_version_download_status(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            json_data={
                "modelType": "checkpoint",
                "modelVersionId": 456,
                "modelId": 78,
                "downloaded": True,
                "filePath": "/tmp/model.safetensors",
            }
        )
    )
    set_payload = _json_payload(set_response)
    assert set_payload == {
        "success": True,
        "modelType": "checkpoint",
        "modelVersionId": 456,
        "hasBeenDownloaded": True,
    }
    assert history_service.marked_downloaded == [
        ("checkpoint", 456, 78, "manual", "/tmp/model.safetensors")
    ]

    set_get_response = await handler.set_model_version_download_status(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            method="GET",
            query={
                "modelType": "embedding",
                "modelVersionId": "789",
                "modelId": "12",
                "downloaded": "false",
            },
        )
    )
    set_get_payload = _json_payload(set_get_response)
    assert set_get_payload == {
        "success": True,
        "modelType": "embedding",
        "modelVersionId": 789,
        "hasBeenDownloaded": False,
    }


class OtherRecordingScanner:
    """Other-scanner stub recording both probe kinds."""

    def __init__(self, versions_by_model_id=None, version_ids=()):
        self.versions_by_model_id = versions_by_model_id or {}
        self.version_ids = set(version_ids)
        self.version_calls: list[int] = []

    async def get_model_versions_by_id(self, model_id):
        self.version_calls.append(model_id)
        return list(self.versions_by_model_id.get(model_id, []))

    async def check_model_version_exists(self, version_id):
        return version_id in self.version_ids


def _set_other_models_enabled(enabled: bool) -> None:
    from py.services.settings_manager import get_settings_manager

    get_settings_manager().set("enable_other_models", enabled)


def _set_workflows_enabled(enabled: bool) -> None:
    from py.services.settings_manager import get_settings_manager

    get_settings_manager().set("enable_workflows", enabled)


@pytest.mark.asyncio
async def test_check_model_exists_with_other_models_enabled():
    """An other-type version resolves through the other scanner when opted in."""
    _set_other_models_enabled(True)
    other_scanner = OtherRecordingScanner(version_ids={400})

    async def other_factory():
        return other_scanner

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_other_scanner=other_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_model_exists(
        FakeRequest(query={"modelId": "5", "modelVersionId": "400"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload == {
        "success": True,
        "exists": True,
        "modelType": "other",
        "hasBeenDownloaded": False,
        "downloadedFiles": [],
    }


@pytest.mark.asyncio
async def test_check_model_exists_skips_other_scanner_when_disabled():
    """Opt-out stays byte-identical: no other probe, modelType stays null."""
    _set_other_models_enabled(False)
    other_scanner = OtherRecordingScanner(versions_by_model_id={5: [{"versionId": 400}]})

    async def other_factory():
        return other_scanner

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_other_scanner=other_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_model_exists(
        FakeRequest(query={"modelId": "5"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload == {
        "success": True,
        "modelType": None,
        "versions": [],
        "downloadedVersionIds": [],
    }
    assert other_scanner.version_calls == []


@pytest.mark.asyncio
async def test_check_models_exist_resolves_other_ids():
    """Mixed lora + vae ids resolve independently in the batch endpoint."""
    _set_other_models_enabled(True)
    lora_scanner = OtherRecordingScanner(
        versions_by_model_id={5: [{"versionId": 11, "name": "v1"}]}
    )
    other_scanner = OtherRecordingScanner(
        versions_by_model_id={6: [{"versionId": 400, "name": "vae-v1"}]}
    )

    async def lora_factory():
        return lora_scanner

    async def other_factory():
        return other_scanner

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=lora_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_other_scanner=other_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_models_exist(
        FakeRequest(query={"modelIds": "5,6"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload["success"] is True
    results = {item["modelId"]: item for item in payload["results"]}
    assert results[5]["modelType"] == "lora"
    assert results[5]["versions"] == [
        {"versionId": 11, "name": "v1", "hasBeenDownloaded": True}
    ]
    assert results[6]["modelType"] == "other"
    assert results[6]["versions"] == [
        {"versionId": 400, "name": "vae-v1", "hasBeenDownloaded": True}
    ]


@pytest.mark.asyncio
async def test_check_models_exist_ignores_other_scanner_when_disabled():
    _set_other_models_enabled(False)
    other_scanner = OtherRecordingScanner(versions_by_model_id={5: [{"versionId": 400}]})

    async def other_factory():
        return other_scanner

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_other_scanner=other_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_models_exist(
        FakeRequest(query={"modelIds": "6"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload["results"] == [
        {
            "modelId": 6,
            "modelType": None,
            "versions": [],
            "downloadedVersionIds": [],
        }
    ]
    assert other_scanner.version_calls == []


@pytest.mark.asyncio
async def test_check_model_exists_with_workflows_enabled():
    """A workflow version resolves through the workflow scanner when opted in."""
    _set_workflows_enabled(True)
    _set_other_models_enabled(False)
    workflow_scanner = OtherRecordingScanner(version_ids={500})

    async def workflow_factory():
        return workflow_scanner

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_workflow_scanner=workflow_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_model_exists(
        FakeRequest(query={"modelId": "5", "modelVersionId": "500"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload == {
        "success": True,
        "exists": True,
        "modelType": "workflow",
        "hasBeenDownloaded": False,
        "downloadedFiles": [],
    }


@pytest.mark.asyncio
async def test_check_model_exists_skips_workflow_scanner_when_disabled():
    """Opt-out stays byte-identical: no workflow probe, modelType stays null."""
    _set_workflows_enabled(False)
    workflow_scanner = OtherRecordingScanner(
        versions_by_model_id={5: [{"versionId": 500}]},
        version_ids={500},
    )

    async def workflow_factory():
        return workflow_scanner

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_workflow_scanner=workflow_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_model_exists(
        FakeRequest(query={"modelId": "5", "modelVersionId": "500"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload == {
        "success": True,
        "exists": False,
        "modelType": None,
        "hasBeenDownloaded": False,
        "downloadedFiles": [],
    }
    assert workflow_scanner.version_calls == []


@pytest.mark.asyncio
async def test_check_model_exists_workflow_history_fallback():
    """A deleted workflow file still reports its versioned download history."""
    _set_workflows_enabled(True)
    _set_other_models_enabled(False)
    history_service = FakeDownloadHistoryService(
        downloaded_by_type={"workflow": {600}}
    )

    async def history_factory():
        return history_service

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_workflow_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=history_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_model_exists(
        FakeRequest(query={"modelId": "5", "modelVersionId": "600"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload["exists"] is False
    assert payload["modelType"] == "workflow"
    assert payload["hasBeenDownloaded"] is True


@pytest.mark.asyncio
async def test_check_models_exist_resolves_workflow_ids():
    """Mixed lora + workflow ids resolve independently in the batch endpoint."""
    _set_workflows_enabled(True)
    _set_other_models_enabled(False)
    lora_scanner = OtherRecordingScanner(
        versions_by_model_id={5: [{"versionId": 11, "name": "v1"}]}
    )
    workflow_scanner = OtherRecordingScanner(
        versions_by_model_id={7: [{"versionId": 700, "name": "flow-v1"}]}
    )

    async def lora_factory():
        return lora_scanner

    async def workflow_factory():
        return workflow_scanner

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=lora_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_workflow_scanner=workflow_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_models_exist(
        FakeRequest(query={"modelIds": "5,7"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload["success"] is True
    results = {item["modelId"]: item for item in payload["results"]}
    assert results[5]["modelType"] == "lora"
    assert results[7]["modelType"] == "workflow"
    assert results[7]["versions"] == [
        {"versionId": 700, "name": "flow-v1", "hasBeenDownloaded": True}
    ]


@pytest.mark.asyncio
async def test_check_models_exist_ignores_workflow_scanner_when_disabled():
    _set_workflows_enabled(False)
    workflow_scanner = OtherRecordingScanner(
        versions_by_model_id={7: [{"versionId": 700}]}
    )

    async def workflow_factory():
        return workflow_scanner

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_workflow_scanner=workflow_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.check_models_exist(
        FakeRequest(query={"modelIds": "7"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert payload["results"] == [
        {
            "modelId": 7,
            "modelType": None,
            "versions": [],
            "downloadedVersionIds": [],
        }
    ]
    assert workflow_scanner.version_calls == []


@pytest.mark.asyncio
@pytest.mark.parametrize("model_type", ["vae", "textencoder", "clip", "other"])
async def test_model_version_download_status_accepts_other_types_when_enabled(
    model_type,
):
    _set_other_models_enabled(True)
    history_service = FakeDownloadHistoryService()

    async def history_factory():
        return history_service

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_other_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=history_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.get_model_version_download_status(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            query={"modelType": model_type, "modelVersionId": "400"}
        )
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload == {
        "success": True,
        "modelType": "other",
        "modelVersionId": 400,
        "hasBeenDownloaded": False,
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("model_type", ["vae", "textencoder", "clip", "other"])
async def test_model_version_download_status_rejects_other_types_when_disabled(
    model_type,
):
    _set_other_models_enabled(False)

    async def history_factory():
        return FakeDownloadHistoryService()

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_other_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=history_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.get_model_version_download_status(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            query={"modelType": model_type, "modelVersionId": "400"}
        )
    )
    payload = _json_payload(response)

    assert response.status == 400
    assert payload == {
        "success": False,
        "error": "Parameter modelType is required",
    }


@pytest.mark.asyncio
async def test_model_version_download_status_rejects_unknown_type():
    """Regression: garbage modelType keeps the legacy 400 error."""
    _set_other_models_enabled(True)

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_other_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
    )

    response = await handler.get_model_version_download_status(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            query={"modelType": "garbage", "modelVersionId": "400"}
        )
    )
    payload = _json_payload(response)

    assert response.status == 400
    assert payload == {
        "success": False,
        "error": "Parameter modelType is required",
    }


def test_create_handler_set_uses_provided_dependencies():
    recorded_handlers: list[dict[str, Any]] = []

    class RecordingHandlerSet:
        def __init__(self, **handlers):
            recorded_handlers.append(handlers)

        def to_route_mapping(self):
            return {}

    class CustomPromptServer:
        instance = SimpleNamespace()

    class FakeUsageStats:
        async def process_execution(self, _prompt_id):  # pragma: no cover - helper
            return None

        async def get_stats(self):  # pragma: no cover - helper
            return {}

    fake_node_registry = SimpleNamespace()

    controller = MiscRoutes(
        settings_service=DummySettings(),
        usage_stats_factory=lambda: FakeUsageStats(),  # pyright: ignore[reportArgumentType]
        prompt_server=CustomPromptServer,  # pyright: ignore[reportArgumentType]
        service_registry_adapter=ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=fake_metadata_provider_factory,
        metadata_archive_manager_factory=fake_metadata_archive_manager_factory,
        metadata_provider_updater=noop_async,
        downloader_factory=dummy_downloader_factory,
        handler_set_factory=RecordingHandlerSet,  # pyright: ignore[reportArgumentType]
        node_registry=fake_node_registry,  # pyright: ignore[reportArgumentType]
        standalone_mode_flag=True,
    )

    controller._create_handler_set()

    assert recorded_handlers, "Expected handler factory to capture handler instances"
    handler_kwargs = recorded_handlers[0]
    node_registry_handler = handler_kwargs["node_registry"]

    assert node_registry_handler._node_registry is fake_node_registry
    assert node_registry_handler._prompt_server is CustomPromptServer
    assert node_registry_handler._standalone_mode is True


def test_is_wsl_returns_true_in_wsl_environment():
    version_content = "Linux version 6.6.87.2-microsoft-standard-WSL2"
    with patch("py.routes.handlers.misc_handlers.open") as mock_open:
        mock_file = MagicMock()
        mock_file.read.return_value = version_content
        mock_open.return_value.__enter__ = MagicMock(return_value=mock_file)
        mock_open.return_value.__exit__ = MagicMock(return_value=False)
        result = _is_wsl()
        assert result is True


def test_is_wsl_returns_false_in_non_wsl_environment():
    version_content = "Linux version 6.6.0-25-generic #26-Ubuntu SMP PREEMPT_DYNAMIC"
    with patch("py.routes.handlers.misc_handlers.open") as mock_open:
        mock_file = MagicMock()
        mock_file.read.return_value = version_content
        mock_open.return_value.__enter__ = MagicMock(return_value=mock_file)
        mock_open.return_value.__exit__ = MagicMock(return_value=False)
        result = _is_wsl()
        assert result is False


def test_is_wsl_returns_false_on_read_error():
    with patch("py.routes.handlers.misc_handlers.open", side_effect=OSError()):
        result = _is_wsl()
        assert result is False


def test_is_wsl_returns_false_on_read_error_builtins():
    with patch("builtins.open", side_effect=OSError()):
        result = _is_wsl()
        assert result is False


def test_wsl_to_windows_path_converts_successfully():
    with patch("subprocess.run") as mock_run:
        mock_result = MagicMock()
        mock_result.stdout = "C:\\Users\\test\\file.txt\n"
        mock_run.return_value = mock_result

        result = _wsl_to_windows_path("/mnt/c/test")
        assert result == "C:\\Users\\test\\file.txt"
        mock_run.assert_called_once()


def test_wsl_to_windows_path_returns_none_on_error():
    with patch("subprocess.run", side_effect=FileNotFoundError()):
        result = _wsl_to_windows_path("/mnt/c/test")
        assert result is None


def test_wsl_to_windows_path_returns_none_on_subprocess_error_plain():
    with patch(
        "subprocess.run", side_effect=subprocess.CalledProcessError(1, "wslpath")
    ):
        result = _wsl_to_windows_path("/mnt/c/test")
        assert result is None


def test_is_docker_returns_true_when_dockerenv_exists():
    with patch("os.path.exists", return_value=True):
        result = _is_docker()
        assert result is True


def test_is_docker_checks_cgroup_when_dockerenv_missing():
    cgroup_content = "1:name=systemd:/docker/abc123\n"
    with patch("os.path.exists", return_value=False):
        with patch("py.routes.handlers.misc_handlers.open") as mock_open:
            mock_file = MagicMock()
            mock_file.read.return_value = cgroup_content
            mock_open.return_value.__enter__ = MagicMock(return_value=mock_file)
            mock_open.return_value.__exit__ = MagicMock(return_value=False)
            result = _is_docker()
            assert result is True


def test_is_docker_detects_kubernetes():
    cgroup_content = "12:pids:/kubepods/besteffort/pod123/abc123\n"
    with patch("os.path.exists", return_value=False):
        with patch("py.routes.handlers.misc_handlers.open") as mock_open:
            mock_file = MagicMock()
            mock_file.read.return_value = cgroup_content
            mock_open.return_value.__enter__ = MagicMock(return_value=mock_file)
            mock_open.return_value.__exit__ = MagicMock(return_value=False)
            result = _is_docker()
            assert result is True


def test_is_docker_returns_false_when_no_docker_detected():
    cgroup_content = "1:name=systemd:/user.slice/user-1000.slice\n"
    with patch("os.path.exists", return_value=False):
        with patch("py.routes.handlers.misc_handlers.open") as mock_open:
            mock_file = MagicMock()
            mock_file.read.return_value = cgroup_content
            mock_open.return_value.__enter__ = MagicMock(return_value=mock_file)
            mock_open.return_value.__exit__ = MagicMock(return_value=False)
            result = _is_docker()
            assert result is False


def test_is_docker_returns_false_on_cgroup_read_error():
    with patch("os.path.exists", return_value=False):
        with patch("py.routes.handlers.misc_handlers.open", side_effect=OSError()):
            result = _is_docker()
            assert result is False


def test_wsl_to_windows_path_returns_none_on_subprocess_error(tmp_path):
    with patch(
        "subprocess.run", side_effect=subprocess.CalledProcessError(1, "wslpath")
    ):
        result = _wsl_to_windows_path("/mnt/c/test")
        assert result is None


# ── DoctorHandler filename conflict tests ──────────────────────────────


@pytest.mark.asyncio
async def test_check_filename_conflicts_returns_ok_when_no_duplicates():
    hash_index = ModelHashIndex()
    async def scanner_factory():
        return DummyDoctorScanner(
            model_type="lora", raw_data=[], hash_index=hash_index
        )

    handler = DoctorHandler(
        settings_service=DummySettings({"civitai_api_key": "token"}),
        scanner_factories=(("lora", "LoRAs", scanner_factory),),
    )

    response = await handler.get_doctor_diagnostics(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    diagnostic_map = {item["id"]: item for item in payload["diagnostics"]}
    assert diagnostic_map["filename_conflicts"]["status"] == "ok"
    assert "No duplicate filenames" in diagnostic_map["filename_conflicts"]["summary"]


@pytest.mark.asyncio
async def test_check_filename_conflicts_detects_duplicates():
    hash_index = ModelHashIndex()
    hash_index.add_entry("abc123", "/a/lora.safetensors")
    hash_index.add_entry("def456", "/b/lora.safetensors")

    async def scanner_factory():
        return DummyDoctorScanner(
            model_type="lora",
            raw_data=[
                {"file_path": "/a/lora.safetensors"},
                {"file_path": "/b/lora.safetensors"},
            ],
            hash_index=hash_index,
        )

    handler = DoctorHandler(
        settings_service=DummySettings({"civitai_api_key": "token"}),
        scanner_factories=(("lora", "LoRAs", scanner_factory),),
    )

    response = await handler.get_doctor_diagnostics(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    diagnostic_map = {item["id"]: item for item in payload["diagnostics"]}
    conflict_diag = diagnostic_map["filename_conflicts"]
    assert conflict_diag["status"] == "warning"
    assert "1 filename(s)" in conflict_diag["summary"]
    assert any("resolve-filename-conflicts" in str(a) for a in conflict_diag.get("actions", []))


@pytest.mark.asyncio
async def test_resolve_filename_conflicts_returns_renamed_list():
    hash_index = ModelHashIndex()
    hash_index.add_entry("abc123", "lora.safetensors")
    hash_index.add_entry("def456", "lora.safetensors")

    async def scanner_factory():
        return DummyDoctorScanner(
            model_type="lora",
            raw_data=[],
            hash_index=hash_index,
        )

    handler = DoctorHandler(
        settings_service=DummySettings({"civitai_api_key": "token"}),
        scanner_factories=(("lora", "LoRAs", scanner_factory),),
    )

    response = await handler.resolve_filename_conflicts(FakeRequest(method="POST"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is True
    # Files don't exist on disk, so nothing gets renamed
    assert payload["count"] == 0


@pytest.mark.asyncio
async def test_resolve_filename_conflicts_handles_scanner_error_gracefully():
    class ErrorScanner:
        model_type = "lora"

        async def get_cached_data(self):
            raise RuntimeError("scanner unavailable")

    async def scanner_factory():
        return ErrorScanner()

    handler = DoctorHandler(
        settings_service=DummySettings({"civitai_api_key": "token"}),
        scanner_factories=(("lora", "LoRAs", scanner_factory),),
    )

    response = await handler.resolve_filename_conflicts(FakeRequest(method="POST"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is True
    assert payload["count"] == 0


async def test_get_init_status_reports_complete_when_all_scanners_ready():
    async def ready_scanner():
        return SimpleNamespace(_cache=object(), is_initializing=lambda: False)

    handler = HealthCheckHandler(
        scanner_getters={
            "lora": ready_scanner,
            "recipe": ready_scanner,
        }
    )

    response = await handler.get_init_status(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["status"] == "complete"
    assert payload["progress"] == 100
    assert "pageType" not in payload


async def test_get_init_status_reports_pending_scanners():
    async def ready_scanner():
        return SimpleNamespace(_cache=object(), is_initializing=lambda: False)

    async def initializing_scanner():
        return SimpleNamespace(_cache=object(), is_initializing=lambda: True)

    async def no_cache_scanner():
        return SimpleNamespace(_cache=None, is_initializing=lambda: False)

    async def failing_scanner():
        raise RuntimeError("scanner unavailable")

    handler = HealthCheckHandler(
        scanner_getters={
            "lora": ready_scanner,
            "checkpoint": initializing_scanner,
            "embedding": no_cache_scanner,
            "recipe": failing_scanner,
        }
    )

    response = await handler.get_init_status(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["status"] == "initializing"
    assert "checkpoint" in payload["details"]
    assert "embedding" in payload["details"]
    assert "recipe" in payload["details"]
    assert "lora" not in payload["details"]


async def test_get_init_status_scopes_to_requesting_page():
    """?page= mirrors the WebSocket per-pageType completion semantics."""

    async def ready_scanner():
        return SimpleNamespace(_cache=object(), is_initializing=lambda: False)

    async def initializing_scanner():
        return SimpleNamespace(_cache=object(), is_initializing=lambda: True)

    handler = HealthCheckHandler(
        scanner_getters={
            "lora": ready_scanner,
            "checkpoint": initializing_scanner,
        }
    )

    # The loras page only waits for the lora scanner, even while the
    # checkpoint scan is still running.
    response = await handler.get_init_status(FakeRequest(method="GET", query={"page": "loras"}))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)
    assert payload["status"] == "complete"

    # The checkpoints page keeps waiting for its own scanner.
    response = await handler.get_init_status(FakeRequest(method="GET", query={"page": "checkpoints"}))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)
    assert payload["status"] == "initializing"
    assert "checkpoint" in payload["details"]

    # No page parameter: aggregate behaviour (every scanner must be done).
    response = await handler.get_init_status(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)
    assert payload["status"] == "initializing"


async def test_get_init_status_reports_scanner_errors():
    """A failed initial scan must not masquerade as 'complete'."""

    async def failed_scanner():
        return SimpleNamespace(
            _cache=object(),
            is_initializing=lambda: False,
            _init_error="disk unreadable",
        )

    async def ready_scanner():
        return SimpleNamespace(_cache=object(), is_initializing=lambda: False)

    handler = HealthCheckHandler(
        scanner_getters={
            "lora": failed_scanner,
            "checkpoint": ready_scanner,
        }
    )

    response = await handler.get_init_status(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)
    assert payload["status"] == "error"
    assert "disk unreadable" in payload["details"]

    # Scoped to a healthy page, the failure of another scanner is irrelevant.
    response = await handler.get_init_status(FakeRequest(method="GET", query={"page": "checkpoints"}))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)
    assert payload["status"] == "complete"

    # A busy scanner takes precedence over a stale error record.
    async def busy_scanner():
        return SimpleNamespace(
            _cache=object(),
            is_initializing=lambda: True,
            _init_error="stale",
        )

    handler = HealthCheckHandler(scanner_getters={"lora": busy_scanner})
    response = await handler.get_init_status(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)
    assert payload["status"] == "initializing"


async def test_get_metadata_fetch_candidates_counts_eligible_models():
    async def lora_scanner():
        return SimpleNamespace(
            _cache=SimpleNamespace(
                raw_data=[
                    {"folder": ""},  # candidate: no metadata yet
                    {"folder": "", "civitai": {"id": 1}},  # already fetched
                    {"folder": "", "skip_metadata_refresh": True},  # opted out
                ]
            ),
        )

    async def no_cache_scanner():
        return SimpleNamespace(_cache=None)

    async def recipe_scanner():
        return SimpleNamespace(_cache=SimpleNamespace(raw_data=[{"folder": ""}]))

    handler = HealthCheckHandler(
        scanner_getters={
            "lora": lora_scanner,
            "checkpoint": no_cache_scanner,
            "recipe": recipe_scanner,
        }
    )

    response = await handler.get_metadata_fetch_candidates(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["success"] is True
    assert payload["counts"] == {"loras": 1, "checkpoints": 0}
    # Recipes have no bulk metadata fetch, so they are never reported.
    assert "recipes" not in payload["counts"]


class StaticMetadataProvider:
    """Metadata provider returning one fixed CivitAI model payload."""

    def __init__(self, payload):
        self.payload = payload

    async def get_model_versions(self, _model_id):
        return self.payload

    async def get_user_models(self, _username, cursor=None):
        return {"items": [], "nextCursor": None}

    async def get_creator_model_count(self, _username):
        return None


def _versions_status_handler(payload, *, other_scanner=None, workflow_scanner=None):
    async def metadata_factory():
        return StaticMetadataProvider(payload)

    async def other_factory():
        return other_scanner

    async def workflow_factory():
        return workflow_scanner

    return ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_other_scanner=other_factory,
            get_workflow_scanner=workflow_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=metadata_factory,
    )


@pytest.mark.asyncio
async def test_get_model_versions_status_unsupported_type_is_read_only():
    """A type with no scanner answers 200 with a read-only list + reason."""
    handler = _versions_status_handler(
        {
            "name": "Wildcards pack",
            "type": "Wildcards",
            "modelVersions": [
                {"id": 11, "name": "v1", "images": [{"url": "https://img/1.png"}]},
                {"id": 12, "name": "v2", "images": []},
            ],
        }
    )

    response = await handler.get_model_versions_status(
        FakeRequest(query={"modelId": "45448"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["supported"] is False
    assert payload["reason"] == "model_type_unsupported"
    assert payload["modelType"] == "wildcards"
    assert payload["versions"] == [
        {
            "id": 11,
            "name": "v1",
            "thumbnailUrl": "https://img/1.png",
            "inLibrary": False,
            "hasBeenDownloaded": False,
        },
        {
            "id": 12,
            "name": "v2",
            "thumbnailUrl": None,
            "inLibrary": False,
            "hasBeenDownloaded": False,
        },
    ]


@pytest.mark.asyncio
async def test_get_model_versions_status_other_disabled_is_read_only():
    """The opt-in gate keeps its own reason instead of the permanent one."""
    _set_other_models_enabled(False)
    handler = _versions_status_handler(
        {
            "name": "SDXL VAE",
            "type": "VAE",
            "modelVersions": [{"id": 333245, "name": "SDXL-VAE", "images": []}],
        }
    )

    response = await handler.get_model_versions_status(
        FakeRequest(query={"modelId": "296576"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["supported"] is False
    assert payload["reason"] == "other_models_disabled"
    assert payload["modelType"] == "vae"


@pytest.mark.asyncio
async def test_get_model_versions_status_workflows_disabled_is_read_only():
    """A disabled Workflow management switch gets its own machine reason."""
    _set_workflows_enabled(False)
    handler = _versions_status_handler(
        {
            "name": "Some Workflow",
            "type": "Workflows",
            "modelVersions": [{"id": 3432776, "name": "v10.4", "images": []}],
        }
    )

    response = await handler.get_model_versions_status(
        FakeRequest(query={"modelId": "2221604"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["supported"] is False
    assert payload["reason"] == "workflows_disabled"
    assert payload["modelType"] == "workflows"


@pytest.mark.asyncio
async def test_get_model_versions_status_workflows_enabled_is_interactive():
    """Enabled Workflow management enriches the list from the workflow scanner."""
    _set_workflows_enabled(True)
    workflow_scanner = OtherRecordingScanner(
        versions_by_model_id={2221604: [{"versionId": 3432776}]}
    )
    handler = _versions_status_handler(
        {
            "name": "Some Workflow",
            "type": "Workflows",
            "modelVersions": [{"id": 3432776, "name": "v10.4", "images": []}],
        },
        workflow_scanner=workflow_scanner,
    )

    response = await handler.get_model_versions_status(
        FakeRequest(query={"modelId": "2221604"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["supported"] is True
    assert "reason" not in payload
    assert payload["versions"] == [
        {
            "id": 3432776,
            "name": "v10.4",
            "thumbnailUrl": None,
            "inLibrary": True,
            "hasBeenDownloaded": False,
        }
    ]


@pytest.mark.asyncio
async def test_get_model_versions_status_supported_type_stays_interactive():
    """A managed type keeps the existing enriched, fully interactive payload."""
    handler = _versions_status_handler(
        {
            "name": "Some LoRA",
            "type": "LORA",
            "modelVersions": [{"id": 1, "name": "v1", "images": []}],
        }
    )

    response = await handler.get_model_versions_status(
        FakeRequest(query={"modelId": "5"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["supported"] is True
    assert "reason" not in payload
    assert payload["versions"] == [
        {
            "id": 1,
            "name": "v1",
            "thumbnailUrl": None,
            "inLibrary": False,
            "hasBeenDownloaded": False,
        }
    ]


@pytest.mark.asyncio
async def test_get_model_versions_status_surfaces_not_found_details():
    """A missing CivitAI model keeps the provider's diagnostic message."""

    class NotFoundProvider:
        async def get_model_versions(self, _model_id):
            raise ResourceNotFoundError("Civitai model 3390681 was not found")

    async def metadata_factory():
        return NotFoundProvider()

    handler = ModelLibraryHandler(
        ServiceRegistryAdapter(
            get_lora_scanner=fake_scanner_factory,
            get_checkpoint_scanner=fake_scanner_factory,
            get_embedding_scanner=fake_scanner_factory,
            get_other_scanner=fake_scanner_factory,
            get_downloaded_version_history_service=fake_download_history_service_factory,
        ),
        metadata_provider_factory=metadata_factory,
    )

    response = await handler.get_model_versions_status(
        FakeRequest(query={"modelId": "3390681"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 404
    assert payload["success"] is False
    assert "3390681" in payload["error"]


class DummySidecarMigrationUseCase:
    def __init__(self, result):
        self.result = result
        self.calls = []

    async def execute_with_error_handling(self, *, direction, progress_cb=None, force=False, old_root=None):
        self.calls.append({"direction": direction, "force": force, "old_root": old_root})
        return self.result


def _sidecar_migration_handler(result):
    use_case = DummySidecarMigrationUseCase(result)
    handler = SidecarMigrationHandler(
        use_case_factory=lambda: use_case,
        progress_callback_factory=lambda: None,
    )
    return handler, use_case


@pytest.mark.asyncio
async def test_sidecar_migration_handler_runs_to_centralized():
    result = {"success": True, "direction": "to_centralized", "moved": 3}
    handler, use_case = _sidecar_migration_handler(result)

    response = await handler.migrate_sidecars(
        FakeRequest(json_data={"direction": "to_centralized", "force": True})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["moved"] == 3
    assert use_case.calls == [{"direction": "to_centralized", "force": True, "old_root": ""}]


@pytest.mark.asyncio
async def test_sidecar_migration_handler_rejects_bad_direction():
    handler, use_case = _sidecar_migration_handler({"success": True})

    response = await handler.migrate_sidecars(
        FakeRequest(json_data={"direction": "sideways"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 400
    assert payload["success"] is False
    assert use_case.calls == []


@pytest.mark.asyncio
async def test_sidecar_migration_handler_accepts_get_query_params():
    result = {"success": True, "direction": "to_alongside", "moved": 0}
    handler, use_case = _sidecar_migration_handler(result)

    response = await handler.migrate_sidecars(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            query={"direction": "to_alongside", "force": "true"},
            method="GET",
        )
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert use_case.calls == [{"direction": "to_alongside", "force": True, "old_root": ""}]


@pytest.mark.asyncio
async def test_sidecar_migration_handler_guard_refusal_is_400():
    result = {"success": False, "error": "sidecar storage is already centralized"}
    handler, use_case = _sidecar_migration_handler(result)

    response = await handler.migrate_sidecars(
        FakeRequest(json_data={"direction": "to_centralized"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 400
    assert payload["success"] is False
    assert "already centralized" in payload["error"]
    assert use_case.calls == [{"direction": "to_centralized", "force": False, "old_root": ""}]


@pytest.mark.asyncio
async def test_sidecar_migration_handler_relocate_root_passes_old_root():
    result = {"success": True, "direction": "relocate_root", "moved": 5}
    handler, use_case = _sidecar_migration_handler(result)

    response = await handler.migrate_sidecars(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            json_data={
                "direction": "relocate_root",
                "old_root": "/old/sidecars",
                "force": True,
            }
        )
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert use_case.calls == [
        {"direction": "relocate_root", "force": True, "old_root": "/old/sidecars"}
    ]


@pytest.mark.asyncio
async def test_sidecar_migration_handler_relocate_root_requires_old_root():
    handler, use_case = _sidecar_migration_handler({"success": True})

    response = await handler.migrate_sidecars(
        FakeRequest(json_data={"direction": "relocate_root"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 400
    assert "old_root" in payload["error"]
    assert use_case.calls == []


@pytest.mark.asyncio
async def test_trigger_gloss_handler_returns_results_by_item_key():
    class GlossService:
        async def resolve_many(self, texts, target_language, *, provider="google", retry=False):
            assert texts == ["long hair", "sks"]
            assert target_language == "zh-CN"
            assert provider == "google"
            assert retry is False
            return {
                "long hair": {"status": "translated", "text": "长发", "source": "google"},
            }

    handler = TriggerGlossHandler(GlossService())
    response = await handler.resolve_trigger_gloss(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            json_data={
                "target_language": "zh",
                "items": [
                    {"key": "long hair", "text": "long hair"},
                    {"key": "private", "text": "sks"},
                ],
            }
        )
    )

    assert response.status == 200
    assert _json_payload(response) == {
        "success": True,
        "target_language": "zh-CN",
        "results": {
            "long hair": {"status": "translated", "text": "长发", "source": "google"},
            "private": {"status": "unavailable", "text": "", "source": "none"},
        },
    }


@pytest.mark.asyncio
async def test_trigger_gloss_handler_passes_ai_provider_and_retry():
    class GlossService:
        async def resolve_many(self, texts, target_language, *, provider="google", retry=False):
            assert texts == ["long hair"]
            assert target_language == "zh-CN"
            assert provider == "ai"
            assert retry is True
            return {
                "long hair": {"status": "translated", "text": "长发", "source": "llm"},
            }

    handler = TriggerGlossHandler(GlossService())
    response = await handler.resolve_trigger_gloss(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            json_data={
                "target_language": "zh-CN",
                "provider": "ai",
                "retry": True,
                "items": [{"key": "long hair", "text": "long hair"}],
            }
        )
    )

    assert response.status == 200
    assert _json_payload(response)["results"]["long hair"]["source"] == "llm"


@pytest.mark.asyncio
async def test_trigger_gloss_handler_rejects_unsupported_language():
    handler = TriggerGlossHandler()

    response = await handler.resolve_trigger_gloss(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            json_data={
                "target_language": "unknown",
                "items": [{"key": "tag", "text": "long hair"}],
            }
        )
    )

    assert response.status == 400
    assert "Unsupported target language" in _json_payload(response)["error"]


@pytest.mark.asyncio
async def test_trigger_gloss_handler_rejects_duplicate_keys():
    handler = TriggerGlossHandler()

    response = await handler.resolve_trigger_gloss(
        FakeRequest(  # pyright: ignore[reportArgumentType]
            json_data={
                "target_language": "en",
                "items": [
                    {"key": "same", "text": "first"},
                    {"key": "same", "text": "second"},
                ],
            }
        )
    )

    assert response.status == 400
    assert "unique" in _json_payload(response)["error"]


# --- Global price alerts panel endpoint -------------------------------------


class _AnyHandler:
    def __getattr__(self, _name):
        return lambda request: None


def _stub_misc_handler_set(**overrides) -> MiscHandlerSet:
    names = (
        "health",
        "settings",
        "usage_stats",
        "lora_code",
        "trained_words",
        "model_examples",
        "node_registry",
        "model_library",
        "metadata_archive",
        "backup",
        "filesystem",
        "custom_words",
        "wildcards",
        "supporters",
        "doctor",
        "example_workflows",
        "base_model",
        "model_source_handler",
        "agent_handler",
        "download_routing",
        "sidecar_migration",
        "trigger_gloss",
        "first_run",
    )
    handlers = {name: _AnyHandler() for name in names}
    handlers.update(overrides)
    return MiscHandlerSet(**handlers)


def test_every_misc_route_definition_resolves_to_a_handler():
    """A route added to the table without a mapping entry 500s only on a live
    server, so assert the whole table resolves here."""

    mapping = _stub_misc_handler_set().to_route_mapping()

    assert [
        definition.handler_name
        for definition in MISC_ROUTE_DEFINITIONS
        if definition.handler_name not in mapping
    ] == []


def test_price_alert_endpoints_are_gone():
    """The redesign removed the standalone alerts surface: obtainability is an
    attribute of the update surfaces, so no route may serve an alert list."""

    leftovers = [
        definition
        for definition in MISC_ROUTE_DEFINITIONS
        if "price-alert" in definition.path or "price_alert" in definition.handler_name
    ]

    assert leftovers == []
