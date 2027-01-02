"""Handlers for miscellaneous routes.

The legacy :mod:`py.routes.misc_routes` module bundled HTTP wiring and
business logic in a single class.  This module mirrors the model route
architecture by splitting the responsibilities into dedicated handler
objects that can be composed by the route controller.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import io
import ipaddress
import json
import logging
import time
import os
import platform
import re
import subprocess
import sys
import tempfile
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone
from urllib.parse import parse_qs, quote, unquote, urlparse
from typing import Any, Awaitable, Callable, Dict, Mapping, Optional, Protocol, Sequence

from aiohttp import web

from ...config import config
from ...services.metadata_service import (
    get_metadata_archive_manager,
    update_metadata_providers,
)
from ...services.service_registry import ServiceRegistry
from ...services.model_scanner import PAGE_TYPE_MAP
from ...services.use_cases.bulk_metadata_refresh_use_case import (
    count_fetch_candidates,
)
from ...services.model_lifecycle_service import delete_model_artifacts
from ...services.settings_manager import _get_supported_base_models, get_settings_manager
from ...services.settings_validation import (
    validate_base_model_path_mappings,
    validate_download_root_rules,
    validate_filename_templates,
    validate_path_templates,
    validate_priority_tags,
)
from ...utils.root_paths import normalize_root_identity
from ...services.first_run_manager import get_first_run_manager
from ...services.websocket_manager import ws_manager
from ...services.downloader import get_downloader
from ...services.errors import ResourceNotFoundError
from ...services.llm_service import (
    PROVIDER_PRESETS,
    fetch_ollama_models,
    fetch_profile_model_list,
    get_all_provider_models,
    get_profile_for_provider,
    get_provider_model_ids,
    is_profile_provider,
    normalize_llm_provider_profiles,
    profile_id_from_provider,
)
from ...services.cache_health_monitor import CacheHealthMonitor, CacheHealthStatus
from ...services.trigger_gloss_service import (
    TriggerGlossService,
    normalize_source_text,
    normalize_target_language,
)
from ...services.use_cases.sidecar_migration_use_case import SidecarMigrationUseCase
from ...services.websocket_progress_callback import WebSocketBroadcastCallback
from ...utils.models import BaseModelMetadata
from ...utils.civitai_utils import build_civitai_model_page_url
from ...utils.constants import (
    CIVITAI_USER_MODEL_TYPES,
    DEFAULT_NODE_COLOR,
    NODE_TYPES,
    PREVIEW_EXTENSIONS,
    SUPPORTED_MEDIA_EXTENSIONS,
    VALID_LORA_TYPES,
    VALID_OTHER_CIVITAI_TYPES,
    folder_path_schema,
)
from .model_source_handlers import ModelSourceHandler
from .agent_handlers import AgentHandler
from .download_routing_handlers import DownloadRoutingHandler
from .model_handlers import ModelCivitaiHandler
from ...utils.civitai_utils import rewrite_preview_url
from ...utils.directory_browser import browse_directory, create_directory
from ...utils.example_images_paths import (
    find_non_compliant_items_in_example_images_root,
    is_valid_example_images_root,
)
from ...utils.lora_metadata import extract_trained_words
from ...utils.session_logging import get_standalone_session_log_snapshot
from ...utils.settings_paths import resolve_backup_dir, validate_backup_path
from ...utils.sidecar_paths import (
    describe_sidecar_root,
    get_configured_sidecar_root,
    get_metadata_path,
    get_preview_dir,
    get_sidecar_dir,
    get_storage_mode,
    get_unmatched_sidecar_components,
)
from ...utils.usage_stats import UsageStats
from .base_model_handlers import BaseModelHandlerSet

logger = logging.getLogger(__name__)


def _get_project_root() -> str:
    current_file = os.path.abspath(__file__)
    return os.path.dirname(
        os.path.dirname(os.path.dirname(os.path.dirname(current_file)))
    )


def _get_app_version_string() -> str:
    from ...utils.git_refs import read_git_head

    version = "1.0.0"
    short_hash = "stable"
    try:
        import toml

        root_dir = _get_project_root()
        pyproject_path = os.path.join(root_dir, "pyproject.toml")

        if os.path.exists(pyproject_path):
            with open(pyproject_path, "r", encoding="utf-8") as handle:
                data = toml.load(handle)
                version = (
                    data.get("project", {}).get("version", "1.0.0").replace("v", "")
                )

        git_dir = os.path.join(root_dir, ".git")
        if os.path.exists(git_dir):
            head_sha, _branch = read_git_head(root_dir)
            if head_sha:
                short_hash = head_sha[:7]
            else:
                try:
                    import git

                    repo = git.Repo(root_dir)
                    short_hash = repo.head.commit.hexsha[:7]
                except Exception:
                    pass
    except Exception as exc:  # pragma: no cover - defensive logging
        logger.debug("Failed to resolve app version for doctor diagnostics: %s", exc)

    return f"{version}-{short_hash}"


def _get_comfyui_version_string() -> str | None:
    """Return the running ComfyUI version when imported inside ComfyUI."""
    try:
        import comfyui_version  # pyright: ignore[reportMissingImports]

        version = getattr(comfyui_version, "__version__", "")
    except Exception:
        return None
    return str(version) if version else None


def _get_frontend_version_string() -> str | None:
    """Return the installed comfyui-frontend-package version, if present."""
    try:
        from importlib import metadata

        return metadata.version("comfyui-frontend-package")
    except Exception:
        return None


def _collect_environment_info(app_version: str) -> dict[str, Any]:
    """Collect the version details shown in Settings -> About.

    ComfyUI packages only exist in plugin mode, so they are skipped entirely in
    standalone mode; Python and OS details are always available.
    """
    standalone = os.environ.get("LORA_MANAGER_STANDALONE", "0") == "1"
    return {
        "app_version": app_version,
        "comfyui_version": None if standalone else _get_comfyui_version_string(),
        "frontend_version": None if standalone else _get_frontend_version_string(),
        "python_version": platform.python_version(),
        "platform": platform.platform(),
        "standalone": standalone,
    }


def _sanitize_sensitive_data(payload: Any) -> Any:
    sensitive_markers = (
        "api_key",
        "apikey",
        "token",
        "password",
        "secret",
        "authorization",
    )

    if isinstance(payload, dict):
        sanitized: dict[str, Any] = {}
        for key, value in payload.items():
            normalized_key = str(key).lower()
            if any(marker in normalized_key for marker in sensitive_markers):
                if isinstance(value, str) and value:
                    sanitized[key] = f"{value[:4]}***{value[-2:]}" if len(value) > 6 else "***"
                else:
                    sanitized[key] = "***"
            else:
                sanitized[key] = _sanitize_sensitive_data(value)
        return sanitized

    if isinstance(payload, list):
        return [_sanitize_sensitive_data(item) for item in payload]

    if isinstance(payload, str):
        return _sanitize_sensitive_text(payload)

    return payload


def _sanitize_sensitive_text(value: str) -> str:
    if not value:
        return value

    redacted = value
    patterns = (
        (
            r'(?i)("authorization"\s*:\s*")Bearer\s+([^"]+)(")',
            r'\1Bearer ***\3',
        ),
        (
            r'(?i)("x[-_]?api[-_]?key"\s*:\s*")([^"]+)(")',
            r'\1***\3',
        ),
        (
            r'(?i)("api[_-]?key"\s*:\s*")([^"]+)(")',
            r'\1***\3',
        ),
        (
            r'(?i)("token"\s*:\s*")([^"]+)(")',
            r'\1***\3',
        ),
        (
            r'(?i)("password"\s*:\s*")([^"]+)(")',
            r'\1***\3',
        ),
        (
            r'(?i)("secret"\s*:\s*")([^"]+)(")',
            r'\1***\3',
        ),
        (
            r"(?i)\b(authorization\s*[:=]\s*bearer\s+)([A-Za-z0-9._\-+/=]+)",
            r"\1***",
        ),
        (
            r"(?i)\b(x[-_]?api[-_]?key\s*[:=]\s*)([^\s,;]+)",
            r"\1***",
        ),
        (
            r"(?i)\b(api[_-]?key\s*[:=]\s*)([^\s,;]+)",
            r"\1***",
        ),
        (
            r"(?i)\b(token\s*[:=]\s*)([^\s,;]+)",
            r"\1***",
        ),
        (
            r"(?i)\b(password\s*[:=]\s*)([^\s,;]+)",
            r"\1***",
        ),
        (
            r"(?i)\b(secret\s*[:=]\s*)([^\s,;]+)",
            r"\1***",
        ),
    )

    import re

    for pattern, replacement in patterns:
        redacted = re.sub(pattern, replacement, redacted)

    return redacted


def _read_log_file_tail(path: str, max_bytes: int = 64 * 1024) -> str:
    if not path or not os.path.isfile(path):
        return ""

    with open(path, "rb") as handle:
        handle.seek(0, os.SEEK_END)
        file_size = handle.tell()
        handle.seek(max(file_size - max_bytes, 0))
        payload = handle.read()

    return payload.decode("utf-8", errors="replace")


def _read_text_file_head(path: str, max_bytes: int = 8 * 1024) -> str:
    if not path or not os.path.isfile(path):
        return ""

    with open(path, "rb") as handle:
        payload = handle.read(max_bytes)

    return payload.decode("utf-8", errors="replace")


def _extract_startup_marker(text: str, label: str) -> str | None:
    if not text:
        return None

    pattern = re.compile(rf"{re.escape(label)}\s*:\s*([^\r\n]+)")
    match = pattern.search(text)
    if not match:
        return None

    return match.group(1).strip()


def _format_comfyui_log_entries(entries: Sequence[Mapping[str, Any]] | None) -> str:
    if not entries:
        return ""

    rendered: list[str] = []
    for entry in entries:
        timestamp = str(entry.get("t", "")).strip()
        message = str(entry.get("m", ""))
        if not message:
            continue

        if timestamp:
            rendered.append(f"{timestamp} - {message}")
        else:
            rendered.append(message)

    if not rendered:
        return ""

    text = "".join(rendered)
    if text.endswith("\n"):
        return text
    return f"{text}\n"


def _get_embedded_comfyui_log_path() -> str:
    return os.path.abspath(
        os.path.join(_get_project_root(), "..", "..", "user", "comfyui.log")
    )


def _collect_comfyui_session_logs(
    *,
    log_entries: Sequence[Mapping[str, Any]] | None = None,
    log_file_path: str | None = None,
) -> dict[str, Any]:
    if log_entries is None:
        try:
            import app.logger as comfy_logger  # pyright: ignore[reportMissingImports]

            log_entries = list(comfy_logger.get_logs() or [])
        except Exception as exc:  # pragma: no cover - environment dependent
            logger.debug("Failed to read ComfyUI in-memory logs: %s", exc)
            log_entries = []

    session_log_text = _format_comfyui_log_entries(log_entries)
    session_started_at = _extract_startup_marker(
        session_log_text, "** ComfyUI startup time"
    )
    if not session_started_at and log_entries:
        session_started_at = str(log_entries[0].get("t", "")).strip() or None

    resolved_log_path = os.path.abspath(log_file_path or _get_embedded_comfyui_log_path())
    persisted_log_text = ""
    notes: list[str] = []

    if os.path.isfile(resolved_log_path):
        head_text = _read_text_file_head(resolved_log_path)
        file_started_at = _extract_startup_marker(head_text, "** ComfyUI startup time")
        if session_started_at and file_started_at and file_started_at == session_started_at:
            persisted_log_text = _read_log_file_tail(resolved_log_path)
        elif session_started_at and file_started_at and file_started_at != session_started_at:
            notes.append(
                "Persistent ComfyUI log file does not match the current process session."
            )
        elif not session_started_at and file_started_at:
            persisted_log_text = _read_log_file_tail(resolved_log_path)
            session_started_at = file_started_at
        else:
            notes.append(
                "Persistent ComfyUI log file is missing a startup marker and was not trusted as the current session log."
            )
    else:
        notes.append("Persistent ComfyUI log file was not found.")

    source_method = "comfyui_in_memory"
    if persisted_log_text:
        source_method = "comfyui_in_memory+current_log_file"
    elif not session_log_text:
        source_method = "unavailable"

    return {
        "mode": "comfyui",
        "session_started_at": session_started_at,
        "session_log_text": session_log_text,
        "persistent_log_path": resolved_log_path,
        "persistent_log_text": persisted_log_text,
        "source_method": source_method,
        "notes": notes,
    }


def _collect_standalone_session_logs(
    *, snapshot: Mapping[str, Any] | None = None
) -> dict[str, Any]:
    snapshot = snapshot or get_standalone_session_log_snapshot()

    if not snapshot:
        return {
            "mode": "standalone",
            "session_started_at": None,
            "session_log_text": "",
            "persistent_log_path": None,
            "persistent_log_text": "",
            "source_method": "unavailable",
            "session_id": None,
            "notes": ["Standalone session logging was not initialized."],
        }

    log_file_path = snapshot.get("log_file_path")
    persisted_log_text = _read_log_file_tail(log_file_path) if log_file_path else ""
    session_log_text = str(snapshot.get("in_memory_text") or "")
    source_method = "standalone_memory"
    if persisted_log_text:
        source_method = "standalone_session_file"
    elif session_log_text:
        source_method = "standalone_memory"
    else:
        source_method = "unavailable"

    return {
        "mode": "standalone",
        "session_started_at": snapshot.get("started_at"),
        "session_log_text": session_log_text,
        "persistent_log_path": log_file_path,
        "persistent_log_text": persisted_log_text,
        "source_method": source_method,
        "session_id": snapshot.get("session_id"),
        "notes": [],
    }


def _collect_backend_session_logs() -> dict[str, Any]:
    standalone_mode = os.environ.get("LORA_MANAGER_STANDALONE", "0") == "1"
    if standalone_mode:
        return _collect_standalone_session_logs()
    return _collect_comfyui_session_logs()


def _is_wsl() -> bool:
    """Check if running in WSL environment."""
    try:
        with open("/proc/version", "r") as f:
            version_info = f.read().lower()
            return "microsoft" in version_info or "wsl" in version_info
    except (OSError, IOError):
        return False


def _is_docker() -> bool:
    """Check if running in Docker container."""
    dockerenv_exists = os.path.exists("/.dockerenv")
    if dockerenv_exists:
        return True

    try:
        with open("/proc/1/cgroup", "r") as f:
            cgroup_content = f.read()
            return (
                "docker" in cgroup_content.lower()
                or "kubepods" in cgroup_content.lower()
            )
    except (OSError, IOError):
        return False


def _wsl_to_windows_path(wsl_path: str) -> str | None:
    """Convert WSL path to Windows path using wslpath."""
    try:
        result = subprocess.run(
            ["wslpath", "-w", wsl_path],
            capture_output=True,
            text=True,
            check=True,
        )
        return result.stdout.strip()
    except (subprocess.CalledProcessError, FileNotFoundError, OSError):
        return None


def _has_gui_display() -> bool:
    """Check whether a GUI session is reachable for xdg-open."""
    return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def _select_in_linux_file_manager(file_path: str) -> bool:
    """Reveal ``file_path`` selected in the desktop file manager.

    Uses the freedesktop ``org.freedesktop.FileManager1.ShowItems`` DBus
    interface, which is supported by GNOME Files (Nautilus), KDE Dolphin,
    Nemo, Caja, and recent Thunar.  Returns ``False`` when the interface is
    unavailable so the caller can fall back to plain ``xdg-open``.
    """
    uri = "file://" + quote(file_path)
    try:
        result = subprocess.run(
            [
                "dbus-send",
                "--session",
                "--print-reply",
                "--dest=org.freedesktop.FileManager1",
                "/org/freedesktop/FileManager1",
                "org.freedesktop.FileManager1.ShowItems",
                f"array:string:{uri}",
                "string:",
            ],
            capture_output=True,
            timeout=5,
        )
    except (FileNotFoundError, subprocess.SubprocessError, OSError):
        return False
    return result.returncode == 0


class PromptServerProtocol(Protocol):
    """Subset of PromptServer used by the handlers."""

    instance: "PromptServerProtocol"
    sockets: dict[str, Any]  # maps clientId (sid) → WebSocketResponse

    def send_sync(
        self, event: str, payload: dict[str, Any] | None = None, sid: str | None = None
    ) -> None:  # pragma: no cover - protocol
        ...


class DownloaderProtocol(Protocol):
    async def refresh_session(self) -> None:  # pragma: no cover - protocol
        ...


class UsageStatsFactory(Protocol):
    def __call__(self) -> UsageStats:  # pragma: no cover - protocol
        ...


class MetadataProviderProtocol(Protocol):
    async def get_model_versions(
        self, model_id: int
    ) -> dict[str, Any] | None:  # pragma: no cover - protocol
        ...

    async def get_user_models(
        self, username: str, cursor: str | None = None
    ) -> Any:  # pragma: no cover - protocol
        ...


class MetadataArchiveManagerProtocol(Protocol):
    async def download_and_extract_database(
        self, progress_callback: Callable[[str, str], None]
    ) -> bool:  # pragma: no cover - protocol
        ...

    async def remove_database(self) -> bool:  # pragma: no cover - protocol
        ...

    def is_database_available(self) -> bool:  # pragma: no cover - protocol
        ...

    def get_database_path(self) -> str | None:  # pragma: no cover - protocol
        ...


class BackupServiceProtocol(Protocol):
    async def create_snapshot(
        self, *, snapshot_type: str = "manual", persist: bool = False
    ) -> dict[str, Any]:  # pragma: no cover - protocol
        ...

    async def restore_snapshot(self, archive_path: str) -> dict[str, Any]:  # pragma: no cover - protocol
        ...

    def get_status(self) -> dict[str, Any]:  # pragma: no cover - protocol
        ...

    def get_available_snapshots(self) -> list[dict[str, Any]]:  # pragma: no cover - protocol
        ...


class NodeRegistry:
    """Thread-safe registry for tracking LoRA nodes across ComfyUI tabs.

    Each connected ComfyUI browser tab (identified by its ``sid`` / ``clientId``)
    registers its own set of workflow nodes.  Queries merge all known tabs into
    a single result so that the calling LM panel always sees *every* available
    target node, regardless of which tab responded fastest.
    """

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        # sid → {unique_id → node_info}
        self._tab_nodes: Dict[str, Dict[str, dict[str, Any]]] = {}
        self._ready = asyncio.Event()
        self._waiting_clients: set[str] = set()

    @property
    def pending_client_count(self) -> int:
        """Number of clients that have not yet responded in the current refresh cycle."""
        return len(self._waiting_clients)

    # ------------------------------------------------------------------
    # Helpers to build one node dict (extracted so it's reused for each tab)
    # ------------------------------------------------------------------
    @staticmethod
    def _build_node_dict(node: dict[str, Any]) -> dict[str, Any]:
        node_id = node["node_id"]
        graph_id = str(node["graph_id"])
        unique_id = f"{graph_id}:{node_id}"
        node_type = node.get("type", "")
        type_id = NODE_TYPES.get(node_type, 0)
        bgcolor = node.get("bgcolor") or DEFAULT_NODE_COLOR

        raw_capabilities = node.get("capabilities")
        capabilities: dict[str, Any] = {}
        if isinstance(raw_capabilities, dict):
            capabilities = dict(raw_capabilities)

        raw_widget_names: list[Any] | None = node.get("widget_names")
        if not isinstance(raw_widget_names, list):
            capability_widget_names = capabilities.get("widget_names")
            raw_widget_names = (
                capability_widget_names
                if isinstance(capability_widget_names, list)
                else None
            )

        widget_names: list[str] = []
        if isinstance(raw_widget_names, list):
            widget_names = [
                str(widget_name)
                for widget_name in raw_widget_names
                if isinstance(widget_name, str) and widget_name
            ]

        if widget_names:
            capabilities["widget_names"] = widget_names
        else:
            capabilities.pop("widget_names", None)

        if "supports_lora" in capabilities:
            capabilities["supports_lora"] = bool(capabilities["supports_lora"])

        comfy_class = node.get("comfy_class")
        if not isinstance(comfy_class, str) or not comfy_class:
            comfy_class = node_type if isinstance(node_type, str) else None

        return {
            "id": node_id,
            "graph_id": graph_id,
            "graph_name": node.get("graph_name"),
            "unique_id": unique_id,
            "bgcolor": bgcolor,
            "title": node.get("title"),
            "type": type_id,
            "type_name": node_type,
            "comfy_class": comfy_class,
            "capabilities": capabilities,
            "widget_names": widget_names,
            "mode": node.get("mode"),
            "marker_role": node.get("marker_role"),
            "exclude_send": bool(node.get("exclude_send")),
        }

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------
    async def register_nodes(self, sid: str, nodes: list[dict[str, Any]]) -> None:
        """Register/replace the node list for a single ComfyUI tab (identified by *sid*)."""
        tab_nodes: dict[str, dict[str, Any]] = {}
        for node in nodes:
            nd = self._build_node_dict(node)
            tab_nodes[nd["unique_id"]] = nd

        async with self._lock:
            prev_count = len(self._tab_nodes.get(sid, {}))
            self._tab_nodes[sid] = tab_nodes
            self._waiting_clients.discard(sid)
            if not self._waiting_clients:
                self._ready.set()
            total_tabs = len(self._tab_nodes)

        if len(nodes) != prev_count or len(nodes) > 0:
            logger.debug(
                "[LM:Registry] stored %s nodes (was %s) for client %s (total tabs: %s)",
                len(nodes), prev_count, sid, total_tabs,
            )

    def prepare_for_refresh(self, active_sids: list[str]) -> None:
        """Set the list of client IDs we expect to hear from during the next refresh cycle."""
        self._ready.clear()
        self._waiting_clients = set(active_sids)

    async def wait_for_all(self, timeout: float = 2.0) -> bool:
        """Block until every client in the current waiting set has responded
        (or *timeout* seconds elapse).  Returns ``True`` if all responded."""
        if not self._waiting_clients:
            return True
        try:
            await asyncio.wait_for(self._ready.wait(), timeout=timeout)
            return True
        except asyncio.TimeoutError:
            return False

    async def get_merged_registry(self, active_sids: set[str] | None = None) -> dict[str, Any]:
        """Return the union of all known tab nodes, pruning any tab that is no
        longer connected."""
        async with self._lock:
            # Garbage-collect stale entries (disconnected tabs)
            stale_sids = []
            if active_sids is not None:
                for sid in list(self._tab_nodes):
                    if sid not in active_sids:
                        stale_sids.append(sid)
                        del self._tab_nodes[sid]
            if stale_sids:
                logger.debug(
                    "[LM:Registry] GC pruned %s disconnected tabs: %s",
                    len(stale_sids), stale_sids,
                )

            merged: dict[str, dict[str, Any]] = {}
            tab_info: dict[str, dict[str, Any]] = {}
            for sid, nodes in self._tab_nodes.items():
                tab_info[sid] = {
                    "node_count": len(nodes),
                    "graph_names": list(
                        {
                            n.get("graph_name")
                            for n in nodes.values()
                            if n.get("graph_name")
                        }
                    ),
                }
                merged.update(nodes)

            return {
                "nodes": merged,
                "node_count": len(merged),
                "tab_count": len(self._tab_nodes),
                "tabs": tab_info,
            }


class HealthCheckHandler:
    def __init__(
        self,
        scanner_getters: Mapping[str, Callable[[], Awaitable[Any]]] | None = None,
        first_run_manager: Any = None,
    ) -> None:
        self._scanner_getters = scanner_getters or {
            "lora": ServiceRegistry.get_lora_scanner,
            "checkpoint": ServiceRegistry.get_checkpoint_scanner,
            "embedding": ServiceRegistry.get_embedding_scanner,
            "other": ServiceRegistry.get_other_scanner,
            "workflow": ServiceRegistry.get_workflow_scanner,
            "recipe": ServiceRegistry.get_recipe_scanner,
        }
        self._uses_default_getters = scanner_getters is None
        self._first_run_manager = first_run_manager

    def _active_scanner_getters(
        self,
    ) -> Mapping[str, Callable[[], Awaitable[Any]]]:
        """Drop the opt-in scanners while their features are disabled."""
        settings = get_settings_manager()
        active = dict(self._scanner_getters)
        if not settings.is_other_models_enabled():
            active.pop("other", None)
        if not settings.is_workflows_enabled():
            active.pop("workflow", None)
        return active

    async def health_check(self, request: web.Request) -> web.Response:
        return web.json_response({"status": "ok"})

    # Page path segment -> scanner names that page's initialization view
    # waits for. The WebSocket progress channel already completes per page
    # (each scanner broadcast carries its pageType), so the polling fallback
    # scopes itself the same way instead of waiting for every scanner.
    _PAGE_SCANNER_NAMES: Mapping[str, tuple[str, ...]] = {
        "loras": ("lora",),
        "checkpoints": ("checkpoint",),
        "embeddings": ("embedding",),
        "other": ("other",),
        "workflows": ("workflow",),
        "recipes": ("recipe",),
    }

    async def get_init_status(self, request: web.Request) -> web.Response:
        """Report scanner initialization status for the requesting page.

        Used by the initialization page's polling fallback when the
        /ws/init-progress WebSocket is unavailable. ``?page=<pageType>``
        scopes the check to that page's scanner(s), mirroring the WebSocket
        completion semantics; without it every active scanner must be done.
        Omits pageType so every page accepts the update.
        """
        scanner_states = await self._collect_scanner_states()

        if (
            self._first_run_manager is not None
            and self._first_run_manager.is_awaiting_first_scan()
        ):
            return web.json_response(
                {
                    "status": "awaiting_first_scan",
                    "awaiting_first_scan": True,
                    "initial_scan_completed": False,
                    "scanners": scanner_states,
                    "details": "Waiting for the initial scan to be confirmed.",
                }
            )

        page = (request.query.get("page") or "").strip().lower()
        scanner_names = self._PAGE_SCANNER_NAMES.get(page)

        pending: list[str] = []
        errors: list[str] = []
        for name, getter in self._active_scanner_getters().items():
            if scanner_names is not None and name not in scanner_names:
                continue
            try:
                scanner = await getter()
            except Exception:
                pending.append(name)
                continue
            is_initializing = getattr(scanner, "is_initializing", None)
            busy = (
                is_initializing()
                if callable(is_initializing)
                else bool(getattr(scanner, "_is_initializing", False))
            )
            if busy:
                pending.append(name)
                continue
            # A failed initial scan leaves an empty cache behind, so the
            # cache-ready check alone would report it as "complete".
            init_error = getattr(scanner, "_init_error", None)
            if init_error:
                errors.append(f"{name}: {init_error}")
                continue
            if getattr(scanner, "_cache", None) is None:
                pending.append(name)

        if pending:
            return web.json_response(
                {
                    "status": "initializing",
                    "awaiting_first_scan": False,
                    "initial_scan_completed": True,
                    "scanners": scanner_states,
                    "stage": "processing",
                    "details": "Initializing: " + ", ".join(pending),
                }
            )
        if errors:
            return web.json_response(
                {
                    "status": "error",
                    "awaiting_first_scan": False,
                    "initial_scan_completed": bool(
                        get_settings_manager().get("initial_scan_completed", False)
                    ),
                    "scanners": scanner_states,
                    "details": "Initialization failed: " + "; ".join(errors),
                }
            )
        return web.json_response(
            {
                "status": "complete",
                "awaiting_first_scan": False,
                "initial_scan_completed": bool(
                    get_settings_manager().get("initial_scan_completed", False)
                ),
                "scanners": scanner_states,
                "progress": 100,
                "details": "Initialization complete",
            }
        )

    async def _collect_scanner_states(self) -> Dict[str, Dict[str, Any]]:
        """Return structured per-scanner readiness for the SPA startup gate.

        Top-level ``status`` keeps its legacy ``?page=`` semantics untouched;
        this map always spans every active scanner so the SPA can unlock
        modules individually as their caches become ready.
        """
        getters: Dict[str, Callable[[], Awaitable[Any]]] = dict(
            self._active_scanner_getters()
        )
        settings = get_settings_manager()
        if self._uses_default_getters and settings.is_wildcards_enabled():
            async def _wildcard_getter():
                return await ServiceRegistry.get_wildcard_scanner()

            getters.setdefault("wildcard", _wildcard_getter)

        snapshot_fn = getattr(ws_manager, "get_init_progress_snapshot", None)
        progress_snapshot: Mapping[str, Any] = (
            snapshot_fn() if callable(snapshot_fn) else {}
        )

        states: Dict[str, Dict[str, Any]] = {}
        for name, getter in getters.items():
            page_type = (
                "recipes" if name == "recipe" else PAGE_TYPE_MAP.get(name, name)
            )
            entry: Dict[str, Any] = {
                "pageType": page_type,
                "ready": False,
                "state": "pending",
                "initializing": False,
            }
            states[name] = entry
            try:
                scanner = await getter()
            except Exception:
                continue

            is_initializing = getattr(scanner, "is_initializing", None)
            busy = (
                bool(is_initializing())
                if callable(is_initializing)
                else bool(getattr(scanner, "_is_initializing", False))
            )
            init_error = getattr(scanner, "_init_error", None)
            if busy:
                entry["state"] = "initializing"
                entry["initializing"] = True
            elif init_error:
                entry["state"] = "error"
                entry["error"] = str(init_error)
            elif getattr(scanner, "_cache", None) is None:
                entry["state"] = "pending"
            else:
                entry["state"] = "ready"
                entry["ready"] = True

            frame = progress_snapshot.get(f"page:{page_type}")
            if not isinstance(frame, Mapping):
                frame = next(
                    (
                        item
                        for item in progress_snapshot.values()
                        if isinstance(item, Mapping)
                        and item.get("scanner_type") == name
                    ),
                    None,
                )
            if isinstance(frame, Mapping):
                for field in (
                    "stage",
                    "progress",
                    "processed",
                    "total",
                    "bytes_done",
                    "bytes_total",
                ):
                    if frame.get(field) is not None:
                        entry[field] = frame[field]
        return states

    async def get_metadata_fetch_candidates(
        self, request: web.Request
    ) -> web.Response:
        """GET /api/lm/metadata-fetch-candidates.

        Count of cached models eligible for a bulk metadata fetch, per page
        type. Backs the one-shot post-first-scan fetch prompt, so the numbers
        must match what the refresh use case would actually process (both
        share ``count_fetch_candidates``). Read-only: only inspects the
        in-memory cache and never triggers a scan — a scanner without a cache
        yet simply contributes zero. Recipes are excluded (no bulk fetch).
        """
        settings = get_settings_manager()
        counts: Dict[str, int] = {}
        for name, getter in self._active_scanner_getters().items():
            page_type = PAGE_TYPE_MAP.get(name)
            if page_type is None:
                continue
            try:
                scanner = await getter()
            except Exception:
                counts[page_type] = 0
                continue
            cache = getattr(scanner, "_cache", None)
            raw_data = getattr(cache, "raw_data", None) if cache is not None else None
            if not raw_data:
                counts[page_type] = 0
                continue
            counts[page_type] = count_fetch_candidates(raw_data, settings=settings)
        return web.json_response({"success": True, "counts": counts})


class FirstRunHandler:
    """Serve the first-run welcome page and kick off the gated initial scan."""

    def __init__(self, first_run_manager: Any = None) -> None:
        self._manager = first_run_manager or get_first_run_manager()

    async def get_first_run_info(self, request: web.Request) -> web.Response:
        """GET /api/lm/first-run-info — roots, sizes and scan estimate."""
        if not self._manager.is_awaiting_first_scan():
            return web.json_response({"status": "completed"})
        info = await self._manager.collect_first_run_info()
        payload = {"status": "awaiting_first_scan"}
        payload.update(info)
        return web.json_response(payload)

    async def start_first_scan(self, request: web.Request) -> web.Response:
        """POST (or GET, for the browser extension) /api/lm/first-scan/start."""
        data: Dict[str, Any] = {}
        if request.method == "POST":
            try:
                body = await request.json()
                if isinstance(body, dict):
                    data.update(body)
            except Exception:
                # Empty or non-JSON body: fall back to query parameters.
                pass
        for key in ("sidecar_storage_mode", "sidecar_storage_path", "defer"):
            if key in request.query:
                data[key] = request.query[key]

        defer = _parse_bool_param(data.get("defer", False))
        try:
            result = await self._manager.start_initial_scan(
                sidecar_storage_mode=data.get("sidecar_storage_mode"),
                sidecar_storage_path=data.get("sidecar_storage_path"),
                defer=defer,
            )
        except ValueError as exc:
            return web.json_response(
                {"success": False, "error": str(exc)}, status=400
            )
        except Exception as exc:  # pragma: no cover - defensive guard
            logger.error(
                "Error starting first scan: %s", exc, exc_info=True
            )
            return web.json_response(
                {"success": False, "error": str(exc)}, status=500
            )
        return web.json_response({"success": True, **result})

    async def resume_initial_scan(self, request: web.Request) -> web.Response:
        """POST /api/lm/initial-scan/resume — run deferred or failed init scans."""
        data: Dict[str, Any] = {}
        if request.method == "POST":
            try:
                body = await request.json()
                if isinstance(body, dict):
                    data.update(body)
            except Exception:
                pass
        raw_targets = data.get("scanners", request.query.get("scanners"))
        targets: Optional[list[str]] = None
        if raw_targets is not None:
            if isinstance(raw_targets, str):
                raw_targets = [
                    part.strip() for part in raw_targets.split(",") if part.strip()
                ]
            if not isinstance(raw_targets, list) or not all(
                isinstance(item, str) for item in raw_targets
            ):
                return web.json_response(
                    {"success": False, "error": "scanners must be a list of strings"},
                    status=400,
                )
            targets = raw_targets

        try:
            result = await self._manager.resume_initial_scan(targets=targets)
        except ValueError as exc:
            return web.json_response(
                {"success": False, "error": str(exc)}, status=400
            )
        except Exception as exc:  # pragma: no cover - defensive guard
            logger.error(
                "Error resuming initial scan: %s", exc, exc_info=True
            )
            return web.json_response(
                {"success": False, "error": str(exc)}, status=500
            )
        return web.json_response({"success": True, **result})


def _parse_bool_param(value: Any) -> bool:
    """Tolerantly parse a boolean from JSON or query-string input."""
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in ("1", "true", "yes", "on")
    return bool(value)


class SupportersHandler:
    """Handler for supporters data."""

    def __init__(self, logger: logging.Logger | None = None) -> None:
        self._logger = logger or logging.getLogger(__name__)

    def _load_supporters(self) -> dict[str, Any]:
        """Load supporters data from JSON file."""
        try:
            current_file = os.path.abspath(__file__)
            root_dir = os.path.dirname(
                os.path.dirname(os.path.dirname(os.path.dirname(current_file)))
            )
            supporters_path = os.path.join(root_dir, "data", "supporters.json")

            if os.path.exists(supporters_path):
                with open(supporters_path, "r", encoding="utf-8") as f:
                    return json.load(f)
        except Exception as e:
            self._logger.debug(f"Failed to load supporters data: {e}")

        return {"specialThanks": [], "allSupporters": [], "totalCount": 0}

    async def get_supporters(self, request: web.Request) -> web.Response:
        """Return supporters data as JSON."""
        try:
            supporters = self._load_supporters()
            return web.json_response({"success": True, "supporters": supporters})
        except Exception as exc:
            self._logger.error("Error loading supporters: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class DoctorHandler:
    """Run environment diagnostics and export a support bundle."""

    def __init__(
        self,
        *,
        settings_service=None,
        civitai_client_factory: Callable[[], Awaitable[Any]] = ServiceRegistry.get_civitai_client,
        scanner_factories: Sequence[tuple[str, str, Callable[[], Awaitable[Any]]]] | None = None,
        app_version_getter: Callable[[], str] = _get_app_version_string,
    ) -> None:
        self._settings = settings_service or get_settings_manager()
        self._civitai_client_factory = civitai_client_factory
        self._scanner_factories = tuple(
            scanner_factories
            or (
                ("lora", "LoRAs", ServiceRegistry.get_lora_scanner),
                ("checkpoint", "Checkpoints", ServiceRegistry.get_checkpoint_scanner),
                ("embedding", "Embeddings", ServiceRegistry.get_embedding_scanner),
                ("other", "Other Models", ServiceRegistry.get_other_scanner),
                ("workflow", "Workflows", ServiceRegistry.get_workflow_scanner),
            )
        )
        self._app_version_getter = app_version_getter

    def _active_scanner_factories(
        self,
    ) -> Sequence[tuple[str, str, Callable[[], Awaitable[Any]]]]:
        """Drop the opt-in scanners while their features are disabled."""
        factories = self._scanner_factories
        if not self._settings.is_other_models_enabled():
            factories = tuple(entry for entry in factories if entry[0] != "other")
        if not self._settings.is_workflows_enabled():
            factories = tuple(entry for entry in factories if entry[0] != "workflow")
        return factories

    async def get_environment(self, request: web.Request) -> web.Response:
        """Return read-only environment details for the Settings About panel."""
        return web.json_response(
            {
                "success": True,
                "environment": _collect_environment_info(self._app_version_getter()),
            }
        )

    async def get_doctor_diagnostics(self, request: web.Request) -> web.Response:
        try:
            client_version = (request.query.get("clientVersion") or "").strip()
            app_version = self._app_version_getter()
            diagnostics = [
                await self._check_civitai_api_key(),
                await self._check_cache_health(),
                await self._check_filename_conflicts(),
                self._check_sidecar_mirror_orphans(),
                self._check_ui_version(client_version, app_version),
            ]

            issue_count = sum(
                1 for item in diagnostics if item.get("status") in {"warning", "error"}
            )
            error_count = sum(1 for item in diagnostics if item.get("status") == "error")
            warning_count = sum(
                1 for item in diagnostics if item.get("status") == "warning"
            )

            overall_status = "ok"
            if error_count:
                overall_status = "error"
            elif warning_count:
                overall_status = "warning"

            return web.json_response(
                {
                    "success": True,
                    "app_version": app_version,
                    "summary": {
                        "status": overall_status,
                        "issue_count": issue_count,
                        "warning_count": warning_count,
                        "error_count": error_count,
                        "checked_at": datetime.now(timezone.utc).isoformat(),
                    },
                    "diagnostics": diagnostics,
                }
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Error building doctor diagnostics: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def repair_doctor_cache(self, request: web.Request) -> web.Response:
        repaired: list[dict[str, Any]] = []
        failures: list[dict[str, str]] = []

        for model_type, label, factory in self._active_scanner_factories():
            try:
                scanner = await factory()
                await scanner.get_cached_data(force_refresh=True, rebuild_cache=True)
                repaired.append({"model_type": model_type, "label": label})
            except Exception as exc:  # pragma: no cover - defensive logging
                logger.error("Doctor cache rebuild failed for %s: %s", model_type, exc, exc_info=True)
                failures.append(
                    {
                        "model_type": model_type,
                        "label": label,
                        "error": str(exc),
                    }
                )

        status = 200 if not failures else 500
        return web.json_response(
            {
                "success": not failures,
                "repaired": repaired,
                "failures": failures,
            },
            status=status,
        )

    async def resolve_filename_conflicts(self, request: web.Request) -> web.Response:
        if self._settings.get("lora_syntax_format", "legacy") == "full":
            return web.json_response({"success": True, "renamed": [], "count": 0})

        renamed: list[dict[str, Any]] = []

        try:
            for model_type, label, factory in self._active_scanner_factories():
                try:
                    scanner = await factory()
                    hash_index = getattr(scanner, "_hash_index", None)
                    if hash_index is None:
                        continue
                    duplicates = {
                        filename: list(paths)
                        for filename, paths in hash_index.get_duplicate_filenames().items()
                    }
                    if not duplicates:
                        continue

                    cache = await scanner.get_cached_data()
                    path_to_model = {m["file_path"]: m for m in cache.raw_data}

                    used_basenames: set[str] = set()
                    for paths in duplicates.values():
                        if paths:
                            used_basenames.add(
                                os.path.splitext(os.path.basename(paths[0]))[0]
                            )

                    for filename, paths in duplicates.items():
                        for idx, path in enumerate(paths):
                            if idx == 0:
                                continue
                            dirname = os.path.dirname(path)
                            base_name = os.path.splitext(os.path.basename(path))[0]
                            ext = os.path.splitext(path)[1]
                            if not ext:
                                continue

                            model_data = path_to_model.get(path)
                            sha256 = (
                                model_data.get("sha256", "") if model_data else ""
                            )
                            hash_provider = (
                                lambda s=sha256: s if s else "0000"
                            )

                            new_filename = (
                                BaseModelMetadata.generate_unique_filename(
                                    dirname,
                                    base_name,
                                    ext,
                                    hash_provider=hash_provider,
                                )
                            )

                            candidate_base = os.path.splitext(new_filename)[0]
                            counter = 1
                            original_base = candidate_base
                            while candidate_base in used_basenames:
                                candidate_base = f"{original_base}-{counter}"
                                new_filename = f"{candidate_base}{ext}"
                                counter += 1
                            used_basenames.add(candidate_base)

                            new_path = os.path.join(dirname, new_filename)

                            if new_filename == os.path.basename(path):
                                continue

                            if not os.path.exists(path):
                                continue

                            old_base_no_ext = os.path.splitext(path)[0]
                            new_base_no_ext = (
                                os.path.splitext(new_path)[0]
                            )

                            os.rename(path, new_path)

                            old_metadata_path = get_metadata_path(path)
                            new_metadata_path = get_metadata_path(new_path)
                            if os.path.exists(old_metadata_path):
                                os.rename(old_metadata_path, new_metadata_path)

                            old_sidecar = old_base_no_ext + ".civitai.info"
                            new_sidecar = new_base_no_ext + ".civitai.info"
                            if os.path.exists(old_sidecar):
                                os.rename(old_sidecar, new_sidecar)

                            for preview_ext in PREVIEW_EXTENSIONS:
                                old_preview = os.path.join(
                                    get_preview_dir(path), base_name + preview_ext
                                )
                                new_preview = os.path.join(
                                    get_preview_dir(new_path),
                                    candidate_base + preview_ext,
                                )
                                if os.path.exists(old_preview):
                                    os.rename(old_preview, new_preview)

                            entry = path_to_model.get(path)
                            if entry:
                                entry = dict(entry)
                                entry["file_name"] = os.path.splitext(new_filename)[0]
                                if entry.get("preview_url"):
                                    old_preview_url = entry["preview_url"].replace("\\", "/")
                                    preview_ext = os.path.splitext(old_preview_url)[1]
                                    if preview_ext:
                                        entry["preview_url"] = os.path.join(
                                            get_preview_dir(new_path),
                                            candidate_base + preview_ext,
                                        ).replace(os.sep, "/")
                                await scanner.update_single_model_cache(
                                    path, new_path, entry
                                )

                            logger.info(
                                "Resolved duplicate filename '%s': "
                                "renamed '%s' to '%s'",
                                filename,
                                path,
                                new_path,
                            )
                            renamed.append({
                                "model_type": model_type,
                                "label": label,
                                "filename": filename,
                                "old_path": path,
                                "new_path": new_path,
                                "new_filename": new_filename,
                            })
                except Exception as exc:  # pragma: no cover - defensive
                    logger.error(
                        "Failed to resolve filename conflicts for %s: %s",
                        model_type,
                        exc,
                        exc_info=True,
                    )

            return web.json_response({
                "success": True,
                "renamed": renamed,
                "count": len(renamed),
            })
        except Exception as exc:
            logger.error(
                "Error resolving filename conflicts: %s", exc, exc_info=True
            )
            return web.json_response(
                {"success": False, "error": str(exc)}, status=500
            )

    async def export_doctor_bundle(self, request: web.Request) -> web.Response:
        try:
            payload = await request.json()
        except Exception:
            payload = {}

        try:
            archive_bytes = self._build_support_bundle(payload)
            timestamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
            headers = {
                "Content-Type": "application/zip",
                "Content-Disposition": f'attachment; filename="lora-manager-doctor-{timestamp}.zip"',
            }
            return web.Response(body=archive_bytes, headers=headers)
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Error exporting doctor bundle: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    def _check_sidecar_mirror_orphans(self) -> dict[str, Any]:
        """Flag centralized sidecars stranded by a moved/removed model root.

        Centralized sidecars live under a per-root mirror directory. A root
        that was moved, renamed, or dropped from the configuration leaves its
        mirror behind; without this check the loss is silent, because the
        scanner simply rebuilds default metadata at the new location.
        """

        actions = [{"id": "open-settings", "label": "Open Settings"}]
        try:
            mode = get_storage_mode()
        except Exception as exc:  # pragma: no cover - defensive fallback
            logger.debug("Doctor: sidecar mode lookup failed: %s", exc)
            mode = "alongside"

        if mode != "centralized":
            return {
                "id": "sidecar_mirror_orphans",
                "title": "Centralized Sidecars",
                "status": "ok",
                "summary": "Sidecar metadata is stored alongside the models.",
                "details": [],
                "actions": actions,
            }

        try:
            orphans = get_unmatched_sidecar_components()
        except Exception as exc:  # pragma: no cover - defensive fallback
            logger.warning("Doctor: sidecar orphan check failed: %s", exc)
            orphans = []

        if not orphans:
            return {
                "id": "sidecar_mirror_orphans",
                "title": "Centralized Sidecars",
                "status": "ok",
                "summary": "Every mirrored sidecar directory is linked to a model root.",
                "details": [f"Root: {describe_sidecar_root().get('root', '')}"],
                "actions": actions,
            }

        details = [
            "Metadata (favorites, notes, tags, usage tips) for these models is on disk but is not being read.",
            "This usually means a model root was moved, renamed, or removed. Restore the original root path in Settings; the mirror is re-linked automatically.",
        ]
        details.extend(
            f"{item['component']} — last known root: {item['last_path'] or 'unknown'}"
            for item in orphans[:5]
        )
        if len(orphans) > 5:
            details.append(f"… and {len(orphans) - 5} more")
        return {
            "id": "sidecar_mirror_orphans",
            "title": "Centralized Sidecars",
            "status": "warning",
            "summary": (
                f"{len(orphans)} sidecar "
                f"director{'y' if len(orphans) == 1 else 'ies'} could not be "
                "linked to a configured model root."
            ),
            "details": details,
            "actions": actions,
        }

    async def _check_civitai_api_key(self) -> dict[str, Any]:
        api_key = (self._settings.get("civitai_api_key", "") or "").strip()
        if not api_key:
            return {
                "id": "civitai_api_key",
                "title": "Civitai API Key",
                "status": "warning",
                "summary": "Civitai API key is not configured.",
                "details": [
                    "Downloads and authenticated Civitai requests may fail until a valid API key is saved."
                ],
                "actions": [{"id": "open-settings", "label": "Open Settings"}],
            }

        obvious_placeholders = {"your_api_key", "changeme", "placeholder", "none"}
        if api_key.lower() in obvious_placeholders:
            return {
                "id": "civitai_api_key",
                "title": "Civitai API Key",
                "status": "error",
                "summary": "Civitai API key looks like a placeholder value.",
                "details": ["Replace the placeholder with a real key from your Civitai account settings."],
                "actions": [{"id": "open-settings", "label": "Open Settings"}],
            }

        try:
            client = await self._civitai_client_factory()
            success, result = await client._make_request(  # noqa: SLF001 - internal diagnostic probe
                "GET",
                f"{client.base_url}/models",
                use_auth=True,
                params={"limit": 1},
            )
            if success:
                return {
                    "id": "civitai_api_key",
                    "title": "Civitai API Key",
                    "status": "ok",
                    "summary": "Civitai API key is configured and accepted.",
                    "details": [],
                    "actions": [{"id": "open-settings", "label": "Open Settings"}],
                }

            error_text = str(result)
            lowered = error_text.lower()
            if any(token in lowered for token in ("401", "403", "unauthorized", "forbidden", "invalid")):
                return {
                    "id": "civitai_api_key",
                    "title": "Civitai API Key",
                    "status": "error",
                    "summary": "Configured Civitai API key was rejected.",
                    "details": [error_text],
                    "actions": [{"id": "open-settings", "label": "Open Settings"}],
                }

            return {
                "id": "civitai_api_key",
                "title": "Civitai API Key",
                "status": "warning",
                "summary": "Unable to confirm whether the Civitai API key is valid.",
                "details": [error_text],
                "actions": [{"id": "open-settings", "label": "Open Settings"}],
            }
        except Exception as exc:  # pragma: no cover - network/path dependent
            logger.warning("Doctor API key validation failed: %s", exc)
            return {
                "id": "civitai_api_key",
                "title": "Civitai API Key",
                "status": "warning",
                "summary": "Could not validate the Civitai API key right now.",
                "details": [str(exc)],
                "actions": [{"id": "open-settings", "label": "Open Settings"}],
            }

    async def _check_cache_health(self) -> dict[str, Any]:
        details: list[dict[str, Any]] = []
        overall_status = "ok"
        summary = "All model caches look healthy."

        for model_type, label, factory in self._active_scanner_factories():
            try:
                scanner = await factory()
                persisted = None
                persistent_cache = getattr(scanner, "_persistent_cache", None)
                if persistent_cache and hasattr(persistent_cache, "load_cache"):
                    loop = asyncio.get_event_loop()
                    persisted = await loop.run_in_executor(
                        None,
                        persistent_cache.load_cache,
                        getattr(scanner, "model_type", model_type),
                    )

                raw_data = list(getattr(persisted, "raw_data", None) or [])
                if not raw_data:
                    cache = await scanner.get_cached_data(force_refresh=False)
                    raw_data = list(getattr(cache, "raw_data", None) or [])

                report = CacheHealthMonitor().check_health(raw_data, auto_repair=False)
                report_status = "ok"
                if report.status == CacheHealthStatus.CORRUPTED:
                    report_status = "error"
                elif report.status != CacheHealthStatus.HEALTHY:
                    report_status = "warning"

                details.append(
                    {
                        "model_type": model_type,
                        "label": label,
                        "status": report_status,
                        "message": report.message,
                        "total_entries": report.total_entries,
                        "invalid_entries": report.invalid_entries,
                        "repaired_entries": report.repaired_entries,
                        "corruption_rate": f"{report.corruption_rate:.1%}",
                    }
                )

                if report_status == "error":
                    overall_status = "error"
                elif report_status == "warning" and overall_status == "ok":
                    overall_status = "warning"
            except Exception as exc:  # pragma: no cover - defensive logging
                logger.error("Doctor cache health check failed for %s: %s", model_type, exc, exc_info=True)
                details.append(
                    {
                        "model_type": model_type,
                        "label": label,
                        "status": "error",
                        "message": str(exc),
                    }
                )
                overall_status = "error"

        if overall_status == "warning":
            summary = "One or more model caches contain invalid entries."
        elif overall_status == "error":
            summary = "One or more model caches are corrupted or unavailable."

        return {
            "id": "cache_health",
            "title": "Model Cache Health",
            "status": overall_status,
            "summary": summary,
            "details": details,
            "actions": [{"id": "repair-cache", "label": "Rebuild Cache"}],
        }

    async def _check_filename_conflicts(self) -> dict[str, Any]:
        # When full path syntax is active, duplicate filenames across subfolders
        # are not ambiguous (<lora:subfolder/name:strength>), so skip the check.
        if self._settings.get("lora_syntax_format", "legacy") == "full":
            return {
                "id": "filename_conflicts",
                "title": "Duplicate Filename Conflicts",
                "status": "ok",
                "summary": "Full path syntax is active — duplicate filenames across folders are not ambiguous.",
                "details": [],
                "actions": [],
            }

        all_conflicts: list[dict[str, Any]] = []
        total_conflict_groups = 0
        total_conflict_files = 0

        for model_type, label, factory in self._active_scanner_factories():
            # Duplicate filename detection targets LoRAs which use basename-only
            # syntax (<lora:name:strength>). Checkpoints/embeddings reference
            # models via relative paths with extensions, so conflicts there would
            # be false positives.
            if model_type != "lora":
                continue
            try:
                scanner = await factory()
                hash_index = getattr(scanner, "_hash_index", None)
                if hash_index is None:
                    continue
                duplicates = hash_index.get_duplicate_filenames()
                if not duplicates:
                    continue

                total_conflict_groups += len(duplicates)
                for filename, paths in duplicates.items():
                    total_conflict_files += len(paths)
                    all_conflicts.append({
                        "model_type": model_type,
                        "label": label,
                        "filename": filename,
                        "paths": paths,
                    })
            except Exception as exc:  # pragma: no cover - defensive
                logger.error(
                    "Doctor filename conflict check failed for %s: %s",
                    model_type,
                    exc,
                    exc_info=True,
                )

        if not all_conflicts:
            return {
                "id": "filename_conflicts",
                "title": "Duplicate Filename Conflicts",
                "status": "ok",
                "summary": "No duplicate filenames found across model directories.",
                "details": [],
                "actions": [],
            }

        summary = (
            f"{total_conflict_groups} filename(s) shared by "
            f"{total_conflict_files} files across your library. "
            f"This causes ambiguity when loading LoRAs by name."
        )
        details: list[str | dict[str, Any]] = [
            {
                "conflict_groups": total_conflict_groups,
                "total_conflict_files": total_conflict_files,
            }
        ]

        # Show at most 5 conflict groups inline; note any remainder.
        MAX_VISIBLE_CONFLICTS = 5
        visible_conflicts = all_conflicts[:MAX_VISIBLE_CONFLICTS]
        for conflict in visible_conflicts:
            details.append(
                f"'{conflict['filename']}' "
                f"found in {len(conflict['paths'])} locations"
            )

        hidden_count = len(all_conflicts) - MAX_VISIBLE_CONFLICTS
        if hidden_count > 0:
            details.append(
                f"...and {hidden_count} more duplicate filename group(s)"
            )

        return {
            "id": "filename_conflicts",
            "title": "Duplicate Filename Conflicts",
            "status": "warning",
            "summary": summary,
            "details": details,
            "actions": [
                {
                    "id": "resolve-filename-conflicts",
                    "label": "Resolve Conflicts",
                },
                {
                    "id": "open-settings-syntax-format",
                    "label": "Switch to Full Path Syntax",
                },
            ],
        }

    def _check_ui_version(self, client_version: str, app_version: str) -> dict[str, Any]:
        if client_version and client_version != app_version:
            return {
                "id": "ui_version",
                "title": "UI Version",
                "status": "warning",
                "summary": "Browser is running an older UI bundle than the backend expects.",
                "details": [
                    {
                        "client_version": client_version,
                        "server_version": app_version,
                    }
                ],
                "actions": [{"id": "reload-page", "label": "Reload UI"}],
            }

        return {
            "id": "ui_version",
            "title": "UI Version",
            "status": "ok",
            "summary": "Browser UI bundle matches the backend version.",
            "details": [
                {
                    "client_version": client_version or app_version,
                    "server_version": app_version,
                }
            ],
            "actions": [{"id": "reload-page", "label": "Reload UI"}],
        }

    def _collect_backend_session_logs(self) -> dict[str, Any]:
        return _collect_backend_session_logs()

    def _build_support_bundle(self, payload: dict[str, Any]) -> bytes:
        diagnostics = payload.get("diagnostics") or []
        frontend_logs = payload.get("frontend_logs") or []
        client_context = payload.get("client_context") or {}

        app_version = self._app_version_getter()
        settings_snapshot = _sanitize_sensitive_data(
            getattr(self._settings, "settings", {}) or {}
        )
        startup_messages_getter: Any = getattr(self._settings, "get_startup_messages", None)
        startup_messages = list(startup_messages_getter()) if startup_messages_getter else []

        environment = {
            "app_version": app_version,
            "python_version": sys.version,
            "platform": platform.platform(),
            "cwd": os.getcwd(),
            "standalone_mode": os.environ.get("LORA_MANAGER_STANDALONE", "0") == "1",
            "settings_file": getattr(self._settings, "settings_file", None),
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "client_context": client_context,
        }
        backend_logs = self._collect_backend_session_logs()
        backend_session_text = _sanitize_sensitive_text(
            str(backend_logs.get("session_log_text") or "")
        )
        backend_persisted_text = _sanitize_sensitive_text(
            str(backend_logs.get("persistent_log_text") or "")
        )
        if not backend_session_text and backend_persisted_text:
            backend_session_text = backend_persisted_text
        if not backend_session_text:
            backend_session_text = "No current backend session logs were available.\n"

        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr(
                "doctor-report.json",
                json.dumps(
                    {
                        "app_version": app_version,
                        "diagnostics": diagnostics,
                        "summary": payload.get("summary"),
                    },
                    indent=2,
                    ensure_ascii=False,
                ),
            )
            archive.writestr(
                "settings-sanitized.json",
                json.dumps(settings_snapshot, indent=2, ensure_ascii=False),
            )
            archive.writestr(
                "startup-messages.json",
                json.dumps(startup_messages, indent=2, ensure_ascii=False),
            )
            archive.writestr(
                "environment.json",
                json.dumps(environment, indent=2, ensure_ascii=False),
            )
            archive.writestr(
                "frontend-console.json",
                json.dumps(_sanitize_sensitive_data(frontend_logs), indent=2, ensure_ascii=False),
            )
            archive.writestr("backend-logs.txt", backend_session_text)
            archive.writestr(
                "backend-log-source.json",
                json.dumps(
                    _sanitize_sensitive_data(
                        {
                            "mode": backend_logs.get("mode"),
                            "source_method": backend_logs.get("source_method"),
                            "session_started_at": backend_logs.get("session_started_at"),
                            "session_id": backend_logs.get("session_id"),
                            "persistent_log_path": backend_logs.get("persistent_log_path"),
                            "notes": backend_logs.get("notes") or [],
                        }
                    ),
                    indent=2,
                    ensure_ascii=False,
                ),
            )
            if backend_persisted_text:
                archive.writestr("backend-session-file-tail.txt", backend_persisted_text)

        return buffer.getvalue()


class ExampleWorkflowsHandler:
    """Handler for example workflow templates."""

    def __init__(self, logger: logging.Logger | None = None) -> None:
        self._logger = logger or logging.getLogger(__name__)

    def _get_workflows_dir(self) -> str:
        """Get the example workflows directory path."""
        current_file = os.path.abspath(__file__)
        root_dir = os.path.dirname(
            os.path.dirname(os.path.dirname(os.path.dirname(current_file)))
        )
        return os.path.join(root_dir, "example_workflows")

    def _format_workflow_name(self, filename: str) -> str:
        """Convert filename to human-readable name."""
        name = os.path.splitext(filename)[0]
        name = name.replace("_", " ")
        return name

    async def get_example_workflows(self, request: web.Request) -> web.Response:
        """Return list of available example workflows."""
        try:
            workflows_dir = self._get_workflows_dir()
            workflows = [
                {
                    "value": "Default",
                    "label": "Default (Blank)",
                    "path": None,
                }
            ]

            if os.path.exists(workflows_dir):
                for filename in sorted(os.listdir(workflows_dir)):
                    if filename.endswith(".json"):
                        workflows.append(
                            {
                                "value": filename,
                                "label": self._format_workflow_name(filename),
                                "path": f"example_workflows/{filename}",
                            }
                        )

            return web.json_response({"success": True, "workflows": workflows})
        except Exception as exc:
            self._logger.error(
                "Error listing example workflows: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_example_workflow(self, request: web.Request) -> web.Response:
        """Return a specific example workflow JSON content."""
        try:
            filename = request.match_info.get("filename")
            if not filename:
                return web.json_response(
                    {"success": False, "error": "Filename not provided"}, status=400
                )

            if filename == "Default":
                return web.json_response(
                    {
                        "success": True,
                        "workflow": {
                            "last_node_id": 0,
                            "last_link_id": 0,
                            "nodes": [],
                            "links": [],
                            "groups": [],
                            "config": {},
                            "extra": {},
                            "version": 0.4,
                        },
                    }
                )

            workflows_dir = self._get_workflows_dir()
            filepath = os.path.join(workflows_dir, filename)

            if not os.path.exists(filepath):
                return web.json_response(
                    {"success": False, "error": f"Workflow not found: {filename}"},
                    status=404,
                )

            with open(filepath, "r", encoding="utf-8") as f:
                workflow = json.load(f)

            return web.json_response({"success": True, "workflow": workflow})
        except Exception as exc:
            self._logger.error("Error loading example workflow: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class SettingsHandler:
    """Sync settings between backend and frontend."""

    # Settings keys that should NOT be synced to frontend.
    # All other settings are synced by default.
    _NO_SYNC_KEYS = frozenset(
        {
            # Internal/performance settings (not used by frontend)
            "hash_chunk_size_mb",
            "download_stall_timeout_seconds",
            # Complex internal structures retrieved via separate endpoints
            "folder_paths",
            "libraries",
            "active_library",
            # Sensitive — never expose the actual value to the frontend;
            # frontend receives a boolean instead (*_set).
            "civitai_api_key",
            "huggingface_api_key",
            "llm_api_key",
            "proxy_password",
        }
    )

    _PROXY_KEYS = {
        "proxy_enabled",
        "proxy_host",
        "proxy_port",
        "proxy_username",
        "proxy_password",
        "proxy_type",
    }

    def __init__(
        self,
        *,
        settings_service=None,
        metadata_provider_updater: Callable[
            [], Awaitable[Any]
        ] = update_metadata_providers,
        downloader_factory: Callable[
            [], Awaitable[DownloaderProtocol]
        ] = get_downloader,
    ) -> None:
        self._settings = settings_service or get_settings_manager()
        self._metadata_provider_updater = metadata_provider_updater
        self._downloader_factory = downloader_factory

    async def get_settings(self, request: web.Request) -> web.Response:
        try:
            response_data = {}
            # Sync all settings except those in _NO_SYNC_KEYS
            for key in self._settings.keys():
                if key not in self._NO_SYNC_KEYS:
                    value = self._settings.get(key)
                    if value is not None:
                        response_data[key] = value
            # Sensitive fields: only expose a boolean indicating whether set
            raw_key = self._settings.get("civitai_api_key")
            response_data["civitai_api_key_set"] = bool(raw_key)
            raw_hf_key = self._settings.get("huggingface_api_key")
            response_data["huggingface_api_key_set"] = bool(raw_hf_key)
            raw_llm_key = self._settings.get("llm_api_key")
            response_data["llm_api_key_set"] = bool(raw_llm_key)
            try:
                from ...services.llm_service import LLMService

                response_data["llm_configured"] = bool(
                    LLMService(self._settings).is_configured()
                )
            except Exception as llm_check_error:
                logger.debug("Could not evaluate llm_configured: %s", llm_check_error)
                response_data["llm_configured"] = False
            response_data["proxy_password_set"] = bool(
                self._settings.get("proxy_password")
            )
            # Derived capability flag (not persisted): whether the host exposes
            # any other-model folder at all. Standalone installs only know the
            # folder_paths keys present in settings.json, so the announcement
            # banner uses this to avoid promising a page that cannot list
            # anything.
            try:
                availability = config.get_other_models_availability()
                response_data["other_models_paths_available"] = bool(
                    availability.get("available")
                )
            except Exception as availability_error:  # pragma: no cover - defensive
                logger.debug(
                    "Could not resolve Other Models availability: %s",
                    availability_error,
                )
                response_data["other_models_paths_available"] = None
            standalone_mode = os.environ.get("LORA_MANAGER_STANDALONE", "0") == "1"
            response_data["standalone_mode"] = standalone_mode
            # The workflow library path is LoRA-Manager-only in BOTH modes
            # (the ComfyUI host has no such folder category), so expose it to
            # the settings UI regardless of standalone_mode. Prefer the
            # accessor so the value is normalized consistently.
            get_workflow_path = getattr(self._settings, "get_workflow_path", None)
            if get_workflow_path is not None:
                response_data["workflow_path"] = get_workflow_path()
            elif "workflow_path" not in response_data:
                response_data["workflow_path"] = ""
            # Compatibility for the companion browser extension, which probes a
            # list field to decide whether a workflow root is configured.
            # Workflow management stores one folder; expose it as a one-item
            # list so older extension builds can keep pre-flighting downloads.
            response_data["workflow_folder_paths"] = (
                [response_data["workflow_path"]]
                if response_data["workflow_path"]
                else []
            )
            if standalone_mode:
                # Standalone reads its model roots exclusively from
                # settings.json, so the Model Paths settings UI needs the
                # current values plus the editable-key schema. In plugin mode
                # the paths come from the ComfyUI host and stay hidden.
                folder_paths = self._settings.get("folder_paths") or {}
                # A fresh install is seeded from settings.json.example, whose
                # folder_paths are documentation placeholders — hide them so
                # the UI starts with empty editors instead of fake paths.
                get_placeholders = getattr(
                    self._settings, "get_template_folder_path_placeholders", None
                )
                placeholders = get_placeholders() if get_placeholders else set()
                if placeholders:
                    folder_paths = {
                        key: [p for p in paths if p not in placeholders]
                        if isinstance(paths, list)
                        else paths
                        for key, paths in folder_paths.items()
                    }
                response_data["folder_paths"] = folder_paths
                response_data["folder_path_schema"] = folder_path_schema()
            settings_file = getattr(self._settings, "settings_file", None)
            if settings_file:
                response_data["settings_file"] = settings_file
            # Resolved centralized sidecar root (mode-independent): lets the
            # settings UI show where sidecars actually live, including when the
            # path setting is empty and the default kicks in. inside_repo flags
            # the portable-mode hazard (root inside the plugin folder).
            try:
                sidecar_info = describe_sidecar_root()
                response_data["sidecar_storage_root"] = sidecar_info["root"]
                response_data["sidecar_storage_root_is_default"] = sidecar_info["is_default"]
                response_data["sidecar_storage_root_in_repo"] = sidecar_info["inside_repo"]
            except Exception as sidecar_error:  # pragma: no cover - defensive
                logger.debug(
                    "Could not resolve sidecar storage info: %s", sidecar_error
                )
            messages_getter: Any = getattr(self._settings, "get_startup_messages", None)
            messages = list(messages_getter()) if messages_getter else []
            return web.json_response(
                {
                    "success": True,
                    "settings": response_data,
                    "messages": messages,
                }
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Error getting settings: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_priority_tags(self, request: web.Request) -> web.Response:
        try:
            suggestions = self._settings.get_priority_tag_suggestions()
            return web.json_response({"success": True, "tags": suggestions})
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Error getting priority tags: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def update_settings(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            proxy_changed = False

            # Validate the entire batch before mutating any setting so a later
            # invalid field cannot leave earlier fields partially written.
            for key, value in data.items():
                if value == self._settings.get(key):
                    continue
                if key == "example_images_path" and value:
                    validation_error = self._validate_example_images_path(value)
                    if validation_error:
                        return web.json_response(
                            {"success": False, "error": validation_error}
                        )
                if key == "backup_path":
                    try:
                        data[key] = validate_backup_path(value)
                    except ValueError as exc:
                        return web.json_response(
                            {"success": False, "error": str(exc)}
                        )
                if key == "update_channel" and value not in ("release", "nightly"):
                    return web.json_response(
                        {"success": False, "error": "update_channel must be 'release' or 'nightly'"}
                    )
                if key == "llm_provider_profiles":
                    if not isinstance(value, list):
                        return web.json_response(
                            {
                                "success": False,
                                "error": "llm_provider_profiles must be a list",
                            }
                        )
                    cleaned_profiles = normalize_llm_provider_profiles(value)
                    if len(cleaned_profiles) != len(value):
                        return web.json_response(
                            {
                                "success": False,
                                "error": "Each AI provider preset needs a name and a valid http(s) base URL",
                            }
                        )
                    data[key] = cleaned_profiles
                structured_error: str | None = None
                if key == "download_filename_templates":
                    structured_error = validate_filename_templates(value)
                elif key == "download_path_templates":
                    structured_error = validate_path_templates(value)
                elif key == "base_model_path_mappings":
                    structured_error = validate_base_model_path_mappings(value)
                elif key == "priority_tags":
                    structured_error = validate_priority_tags(value)
                elif key == "download_root_rules":
                    structured_error = validate_download_root_rules(
                        value,
                        self._allowed_roots_getter_for_rules(),
                        supported_base_models=_get_supported_base_models(),
                    )
                if structured_error:
                    return web.json_response(
                        {"success": False, "error": structured_error}
                    )

            if "llm_provider_profiles" in data:
                # Removing the profile in use falls back to the generic
                # Custom provider instead of leaving a dangling provider id.
                valid_profile_ids = {p["id"] for p in data["llm_provider_profiles"]}
                current_provider = data.get(
                    "llm_provider", self._settings.get("llm_provider", "")
                )
                if (
                    is_profile_provider(current_provider)
                    and profile_id_from_provider(current_provider) not in valid_profile_ids
                ):
                    data["llm_provider"] = "custom"

            for key, value in data.items():
                if value == self._settings.get(key):
                    continue

                if value == "__DELETE__" and key in (
                    "proxy_username",
                    "proxy_password",
                ):
                    self._settings.delete(key)
                else:
                    self._settings.set(key, value)

                if key in (
                    "enable_metadata_archive_db",
                    "enable_civarchive_api",
                    "enable_openmodeldb_api",
                    "metadata_provider_order",
                ):
                    await self._metadata_provider_updater()

                if key in self._PROXY_KEYS:
                    proxy_changed = True

            if proxy_changed:
                downloader = await self._downloader_factory()
                await downloader.refresh_session()

            return web.json_response({"success": True})
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Error updating settings: %s", exc, exc_info=True)
            return web.Response(status=500, text=str(exc))

    async def get_llm_models(self, request: web.Request) -> web.Response:
        """Return the model list for a provider.

        For ``ollama`` the list is fetched live from the local Ollama API
        (only models actually pulled locally are shown).  For a user-defined
        profile (``profile:<id>``) the profile's optional model-list URL is
        fetched, sending the saved API key only when the profile opts in.
        Built-in providers use the opencode model catalog.

        Query parameters:
            provider (required): Internal provider id (``openai``, ``ollama``,
                ``profile:<id>``, etc.).
            api_base (optional): Used for ``ollama`` only.

        Returns:
            ``{"success": true, "models": ["gpt-4o", ...]}``.
        """
        provider_id = request.query.get("provider", "").strip()
        if not provider_id:
            return web.json_response(
                {"success": False, "error": "provider query parameter is required", "models": []},
                status=400,
            )

        try:
            if provider_id == "ollama":
                api_base = request.query.get("api_base", "").strip() or self._settings.get("llm_api_base", "")
                if not api_base:
                    api_base = "http://localhost:11434/v1"
                models = await fetch_ollama_models(api_base)
            elif is_profile_provider(provider_id):
                profile = get_profile_for_provider(self._settings, provider_id)
                model_list_url = profile.get("model_list_url", "") if profile else ""
                api_key = ""
                if profile and profile.get("model_list_auth"):
                    api_key = self._settings.get("llm_api_key") or ""
                models = await fetch_profile_model_list(model_list_url, api_key=api_key)
            else:
                models = await get_provider_model_ids(provider_id)
            return web.json_response({"success": True, "models": models})
        except Exception as exc:
            logger.warning("get_llm_models failed for %s: %s", provider_id, exc)
            return web.json_response(
                {"success": False, "error": str(exc), "models": []},
                status=500,
            )

    def _allowed_roots_getter_for_rules(self) -> Callable[[str], set[str]]:
        getter = getattr(self._settings, "_get_allowed_roots", None)
        if callable(getter):
            return lambda model_key: set(getter(model_key))

        def fallback(model_key: str) -> set[str]:
            base_map = self._settings.get("folder_paths", {}) or {}
            extra_map = self._settings.get("extra_folder_paths", {}) or {}
            paths: list[str] = []
            for mp in (base_map, extra_map):
                if hasattr(mp, "get"):
                    raw = mp.get(model_key) or []
                    if isinstance(raw, list):
                        paths.extend(str(p) for p in raw if isinstance(p, str))
            return {normalize_root_identity(p) for p in paths if p.strip()}

        return fallback

    def _validate_example_images_path(self, folder_path: str) -> str | None:
        if not os.path.exists(folder_path):
            return f"Path does not exist: {folder_path}"
        if not os.path.isdir(folder_path):
            return "Please set a dedicated folder for example images."
        if not self._is_dedicated_example_images_folder(folder_path):
            offending = find_non_compliant_items_in_example_images_root(folder_path)
            if offending:
                items_str = ", ".join(repr(item) for item in offending[:5])
                if len(offending) > 5:
                    items_str += f" … and {len(offending) - 5} more"
                return (
                    f"The folder contains items that are not valid example image "
                    f"folders: {items_str}. Please use a dedicated, empty folder "
                    f"for example images to prevent accidental data loss."
                )
            return "Please set a dedicated folder for example images."
        return None

    def _is_dedicated_example_images_folder(self, folder_path: str) -> bool:
        return is_valid_example_images_root(folder_path)

    async def get_provider_models(self, request: web.Request) -> web.Response:
        """Return the model catalog for all built-in preset providers.

        This endpoint is called asynchronously by the settings UI so that
        page rendering never blocks on the remote model catalog fetch.
        """
        catalog_provider_ids = [p for p in PROVIDER_PRESETS if p != "custom"]
        try:
            provider_models = await get_all_provider_models(catalog_provider_ids)
            return web.json_response({"success": True, "models": provider_models})
        except Exception as exc:
            logger.warning("Failed to fetch provider models: %s", exc)
            return web.json_response({"success": False, "models": {}, "error": str(exc)})


class UsageStatsHandler:
    def __init__(self, usage_stats_factory: UsageStatsFactory = UsageStats) -> None:
        self._usage_stats_factory = usage_stats_factory

    async def update_usage_stats(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            prompt_id = data.get("prompt_id")
            if not prompt_id:
                return web.json_response(
                    {"success": False, "error": "Missing prompt_id"}, status=400
                )
            usage_stats = self._usage_stats_factory()
            await usage_stats.process_execution(prompt_id)
            return web.json_response({"success": True})
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to update usage stats: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_usage_stats(self, request: web.Request) -> web.Response:
        try:
            usage_stats = self._usage_stats_factory()
            stats = await usage_stats.get_stats()
            stats_response = {"success": True, "data": stats, "format_version": 2}
            return web.json_response(stats_response)
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to get usage stats: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class LoraCodeHandler:
    def __init__(self, prompt_server: type[PromptServerProtocol]) -> None:
        self._prompt_server = prompt_server

    async def update_lora_code(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            node_ids = data.get("node_ids")
            lora_code = data.get("lora_code", "")
            mode = data.get("mode", "append")

            if not lora_code:
                return web.json_response(
                    {"success": False, "error": "Missing lora_code parameter"},
                    status=400,
                )

            results = []
            if node_ids is None:
                try:
                    self._prompt_server.instance.send_sync(
                        "lora_code_update",
                        {"id": -1, "lora_code": lora_code, "mode": mode},
                    )
                    results.append({"node_id": "broadcast", "success": True})
                except Exception as exc:  # pragma: no cover - defensive logging
                    logger.error("Error broadcasting lora code: %s", exc)
                    results.append(
                        {"node_id": "broadcast", "success": False, "error": str(exc)}
                    )
            else:
                for entry in node_ids:
                    node_identifier = entry
                    graph_identifier = None
                    if isinstance(entry, dict):
                        node_identifier = entry.get("node_id")
                        graph_identifier = entry.get("graph_id")

                    if node_identifier is None:
                        results.append(
                            {
                                "node_id": node_identifier,
                                "graph_id": graph_identifier,
                                "success": False,
                                "error": "Missing node_id parameter",
                            }
                        )
                        continue

                    try:
                        parsed_node_id = int(node_identifier)
                    except (TypeError, ValueError):
                        parsed_node_id = node_identifier

                    payload = {
                        "id": parsed_node_id,
                        "lora_code": lora_code,
                        "mode": mode,
                    }

                    if graph_identifier is not None:
                        payload["graph_id"] = str(graph_identifier)

                    try:
                        self._prompt_server.instance.send_sync(
                            "lora_code_update",
                            payload,
                        )
                        results.append(
                            {
                                "node_id": parsed_node_id,
                                "graph_id": payload.get("graph_id"),
                                "success": True,
                            }
                        )
                    except Exception as exc:  # pragma: no cover - defensive logging
                        logger.error(
                            "Error sending lora code to node %s (graph %s): %s",
                            parsed_node_id,
                            graph_identifier,
                            exc,
                        )
                        results.append(
                            {
                                "node_id": parsed_node_id,
                                "graph_id": payload.get("graph_id"),
                                "success": False,
                                "error": str(exc),
                            }
                        )

            return web.json_response({"success": True, "results": results})
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to update lora code: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_update_lora_code(self, request: web.Request) -> web.Response:
        """GET version of update_lora_code — reads parameters from query string.

        Query params:
          lora_code (required)  — the LoRA syntax to send
          mode     (optional)   — "append" (default) or "replace"
          node_id  (repeatable) — target node id(s), e.g. node_id=3&node_id=5
          node_ids (optional)   — JSON-encoded array for complex references with graph_id:
                                   [{"node_id":3,"graph_id":"g1"}, ...]
        """
        try:
            node_ids_raw = request.query.get("node_ids")
            node_id_list = request.query.getall("node_id", [])
            lora_code = request.query.get("lora_code", "")
            mode = request.query.get("mode", "append")

            if not lora_code:
                return web.json_response(
                    {"success": False, "error": "Missing lora_code parameter"},
                    status=400,
                )

            node_ids = None
            if node_ids_raw:
                try:
                    node_ids = json.loads(node_ids_raw)
                except (json.JSONDecodeError, TypeError):
                    return web.json_response(
                        {"success": False, "error": "node_ids must be a valid JSON array"},
                        status=400,
                    )
                if not isinstance(node_ids, list) or not node_ids:
                    return web.json_response(
                        {"success": False, "error": "node_ids must be a non-empty JSON array"},
                        status=400,
                    )
            elif node_id_list:
                node_ids = node_id_list

            results = []
            if node_ids is None:
                try:
                    self._prompt_server.instance.send_sync(
                        "lora_code_update",
                        {"id": -1, "lora_code": lora_code, "mode": mode},
                    )
                    results.append({"node_id": "broadcast", "success": True})
                except Exception as exc:  # pragma: no cover - defensive logging
                    logger.error("Error broadcasting lora code: %s", exc)
                    results.append(
                        {"node_id": "broadcast", "success": False, "error": str(exc)}
                    )
            else:
                for entry in node_ids:
                    node_identifier = entry
                    graph_identifier = None
                    if isinstance(entry, dict):
                        node_identifier = entry.get("node_id")
                        graph_identifier = entry.get("graph_id")

                    if node_identifier is None:
                        results.append(
                            {
                                "node_id": node_identifier,
                                "graph_id": graph_identifier,
                                "success": False,
                                "error": "Missing node_id parameter",
                            }
                        )
                        continue

                    try:
                        parsed_node_id = int(node_identifier)
                    except (TypeError, ValueError):
                        parsed_node_id = node_identifier

                    payload = {
                        "id": parsed_node_id,
                        "lora_code": lora_code,
                        "mode": mode,
                    }

                    if graph_identifier is not None:
                        payload["graph_id"] = str(graph_identifier)

                    try:
                        self._prompt_server.instance.send_sync(
                            "lora_code_update",
                            payload,
                        )
                        results.append(
                            {
                                "node_id": parsed_node_id,
                                "graph_id": payload.get("graph_id"),
                                "success": True,
                            }
                        )
                    except Exception as exc:  # pragma: no cover - defensive logging
                        logger.error(
                            "Error sending lora code to node %s (graph %s): %s",
                            parsed_node_id,
                            graph_identifier,
                            exc,
                        )
                        results.append(
                            {
                                "node_id": parsed_node_id,
                                "graph_id": payload.get("graph_id"),
                                "success": False,
                                "error": str(exc),
                            }
                        )

            return web.json_response({"success": True, "results": results})
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to update lora code (GET): %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class TrainedWordsHandler:
    async def get_trained_words(self, request: web.Request) -> web.Response:
        try:
            file_path = request.query.get("file_path")
            if not file_path:
                return web.json_response(
                    {"success": False, "error": "Missing file_path parameter"},
                    status=400,
                )
            if not os.path.exists(file_path):
                return web.json_response(
                    {"success": False, "error": "File not found"}, status=404
                )
            if not file_path.endswith(".safetensors"):
                return web.json_response(
                    {"success": False, "error": "File must be a safetensors file"},
                    status=400,
                )

            trained_words, class_tokens = await extract_trained_words(file_path)
            return web.json_response(
                {
                    "success": True,
                    "trained_words": trained_words,
                    "class_tokens": class_tokens,
                }
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to get trained words: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class ModelExampleFilesHandler:
    async def get_model_example_files(self, request: web.Request) -> web.Response:
        try:
            model_path = request.query.get("model_path")
            if not model_path:
                return web.json_response(
                    {"success": False, "error": "Missing model_path parameter"},
                    status=400,
                )
            model_dir = os.path.dirname(model_path)
            if not os.path.exists(model_dir):
                return web.json_response(
                    {"success": False, "error": "Model directory not found"}, status=404
                )

            base_name = os.path.splitext(os.path.basename(model_path))[0]
            files = []
            pattern = f"{base_name}.example."
            for file in os.listdir(model_dir):
                if not file.startswith(pattern):
                    continue
                file_full_path = os.path.join(model_dir, file)
                if not os.path.isfile(file_full_path):
                    continue
                file_ext = os.path.splitext(file)[1].lower()
                if (
                    file_ext not in SUPPORTED_MEDIA_EXTENSIONS["images"]
                    and file_ext not in SUPPORTED_MEDIA_EXTENSIONS["videos"]
                ):
                    continue
                try:
                    index = int(file[len(pattern) :].split(".")[0])
                except (ValueError, IndexError):
                    index = float("inf")
                static_url = config.get_preview_static_url(file_full_path)
                files.append(
                    {
                        "name": file,
                        "path": static_url,
                        "extension": file_ext,
                        "is_video": file_ext in SUPPORTED_MEDIA_EXTENSIONS["videos"],
                        "index": index,
                    }
                )

            files.sort(key=lambda item: item["index"])
            for file in files:
                file.pop("index", None)

            return web.json_response({"success": True, "files": files})
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to get model example files: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)


async def _noop_backup_service() -> None:
    return None


@dataclass
class ServiceRegistryAdapter:
    get_lora_scanner: Callable[[], Awaitable[Any]]
    get_checkpoint_scanner: Callable[[], Awaitable[Any]]
    get_embedding_scanner: Callable[[], Awaitable[Any]]
    get_downloaded_version_history_service: Callable[[], Awaitable[Any]]
    get_backup_service: Callable[[], Awaitable[Any]] = _noop_backup_service
    get_other_scanner: Callable[[], Awaitable[Any]] = ServiceRegistry.get_other_scanner
    get_workflow_scanner: Callable[[], Awaitable[Any]] = ServiceRegistry.get_workflow_scanner


class ModelLibraryHandler:
    #: Model categories whose cached ``civitai.creator.username`` values feed
    #: the creator suggestions endpoint. Workflows are intentionally excluded.
    _CREATOR_MODEL_TYPES = ("lora", "checkpoint", "embedding", "other")

    def __init__(
        self,
        service_registry: ServiceRegistryAdapter,
        metadata_provider_factory: Callable[
            [], Awaitable[MetadataProviderProtocol | None]
        ],
    ) -> None:
        self._service_registry = service_registry
        self._metadata_provider_factory = metadata_provider_factory
        # Creator suggestions are derived from scanner caches. The snapshot is
        # keyed by each scanner's monotonic cache_version, so scans, saves,
        # moves and deletes invalidate it without extra hooks.
        self._creator_index_cache: list[dict[str, Any]] | None = None
        self._creator_index_key: tuple[Any, ...] | None = None
        # Cache of lazily-read sidecar avatars, keyed by lowercased username.
        self._creator_image_cache: dict[str, Optional[str]] = {}

    @staticmethod
    def _normalize_model_type(model_type: str | None) -> str | None:
        if not isinstance(model_type, str):
            return None
        normalized = model_type.strip().lower()
        if normalized in {"lora", "locon", "dora"}:
            return "lora"
        if normalized == "checkpoint":
            return "checkpoint"
        if normalized in {"embedding", "textualinversion"}:
            return "embedding"
        if normalized in VALID_OTHER_CIVITAI_TYPES:
            return "other"
        if normalized in {"workflow", "workflows", "comfyworkflows"}:
            return "workflow"
        return None

    async def _get_scanner_for_type(self, model_type: str | None):
        normalized_type = self._normalize_model_type(model_type)
        if normalized_type == "lora":
            return normalized_type, await self._service_registry.get_lora_scanner()
        if normalized_type == "checkpoint":
            return normalized_type, await self._service_registry.get_checkpoint_scanner()
        if normalized_type == "embedding":
            return normalized_type, await self._service_registry.get_embedding_scanner()
        if normalized_type == "other":
            # Opt-in feature: the other scanner only resolves while the master
            # switch is on, so callers keep returning the legacy "required"
            # error (400) when it is off.
            if not get_settings_manager().is_other_models_enabled():
                return None, None
            return normalized_type, await self._service_registry.get_other_scanner()
        if normalized_type == "workflow":
            # Same opt-in posture as other models.
            if not get_settings_manager().is_workflows_enabled():
                return None, None
            return normalized_type, await self._service_registry.get_workflow_scanner()
        return None, None

    async def _get_download_history_service(self):
        return await self._service_registry.get_downloaded_version_history_service()
    @staticmethod
    def _build_creator_index(
        entries_by_type: Mapping[str, Sequence[Mapping[str, Any]]],
    ) -> list[dict[str, Any]]:
        """Aggregate creator usernames from cached model entries.

        Duplicate spellings are folded case-insensitively. The canonical
        spelling is the variant used by the most entries (first seen wins on a
        tie), matching how the library is displayed elsewhere.
        """
        totals: dict[str, int] = {}
        spellings: dict[str, dict[str, int]] = {}
        images: dict[str, str] = {}
        sample_paths: dict[str, str] = {}

        for entries in entries_by_type.values():
            for item in entries:
                if not isinstance(item, Mapping) or item.get("exclude"):
                    continue
                civitai = item.get("civitai")
                if not isinstance(civitai, Mapping):
                    continue
                creator = civitai.get("creator")
                if not isinstance(creator, Mapping):
                    continue
                username = creator.get("username")
                if not isinstance(username, str):
                    continue
                username = username.strip()
                if not username:
                    continue
                key = username.lower()
                totals[key] = totals.get(key, 0) + 1
                variants = spellings.setdefault(key, {})
                variants[username] = variants.get(username, 0) + 1
                image = creator.get("image")
                if isinstance(image, str) and image and key not in images:
                    images[key] = image
                file_path = item.get("file_path")
                if isinstance(file_path, str) and file_path and key not in sample_paths:
                    sample_paths[key] = file_path

        creators: list[dict[str, Any]] = []
        for key, count in totals.items():
            variants = spellings.get(key) or {}
            canonical = max(variants.items(), key=lambda item: item[1])[0] if variants else key
            entry: dict[str, Any] = {"username": canonical, "model_count": count}
            if key in images:
                entry["image"] = images[key]
            if key in sample_paths:
                # Private field: used to lazily read an avatar from a sidecar
                # when the persisted cache predates image storage.
                entry["_file_path"] = sample_paths[key]
            creators.append(entry)
        return creators

    @staticmethod
    def _read_creator_image(file_path: str) -> Optional[str]:
        """Best-effort read of a creator avatar from one model sidecar."""

        try:
            metadata_path = get_metadata_path(file_path)
            if not os.path.isfile(metadata_path):
                return None
            with open(metadata_path, "r", encoding="utf-8") as handle:
                metadata = json.load(handle)
            if not isinstance(metadata, dict):
                return None
            civitai = metadata.get("civitai")
            creator = civitai.get("creator") if isinstance(civitai, dict) else None
            image = creator.get("image") if isinstance(creator, dict) else None
            return image.strip() if isinstance(image, str) and image.strip() else None
        except Exception as exc:  # pragma: no cover - offline sidecar / bad JSON
            logger.debug("Unable to read creator image from %s: %s", file_path, exc)
            return None

    def _enrich_creator_images(self, creators: Sequence[dict[str, Any]]) -> None:
        """Fill missing avatars from a representative sidecar per creator.

        New cache entries carry ``civitai_creator_image``. Libraries persisted
        before that column existed do not, so the few creators actually returned
        by a query fall back to reading one sidecar each (memoized in memory).
        """

        for creator in creators:
            if creator.get("image"):
                continue
            key = str(creator.get("username", "")).lower()
            if key in self._creator_image_cache:
                image = self._creator_image_cache[key]
            else:
                file_path = creator.get("_file_path")
                image = self._read_creator_image(file_path) if isinstance(file_path, str) else None
                self._creator_image_cache[key] = image
            if image:
                creator["image"] = image

    @staticmethod
    def _rank_creators(
        creators: Sequence[Mapping[str, Any]], query: str
    ) -> list[dict[str, Any]]:
        """Filter and rank creators for a query.

        Without a query the list is ordered by model count. With a query the
        order is exact match, prefix match, substring match, then model count
        and name; this matches the picker's documented ranking.
        """
        normalized_query = query.strip().lower()
        items = [dict(creator) for creator in creators]

        if not normalized_query:
            items.sort(
                key=lambda creator: (
                    -int(creator.get("model_count", 0)),
                    str(creator.get("username", "")).lower(),
                )
            )
            return items

        def rank(creator: Mapping[str, Any]) -> tuple[int, int, str]:
            name = str(creator.get("username", "")).lower()
            if name == normalized_query:
                group = 0
            elif name.startswith(normalized_query):
                group = 1
            else:
                group = 2
            return (group, -int(creator.get("model_count", 0)), name)

        filtered = [
            creator
            for creator in items
            if normalized_query in str(creator.get("username", "")).lower()
        ]
        filtered.sort(key=rank)
        return filtered

    async def _get_creator_index(self) -> list[dict[str, Any]]:
        entries_by_type: dict[str, Sequence[Mapping[str, Any]]] = {}
        version_parts: list[tuple[str, int, int]] = []

        for model_type in self._CREATOR_MODEL_TYPES:
            _, scanner = await self._get_scanner_for_type(model_type)
            if scanner is None:
                continue
            try:
                cache = await scanner.get_cached_data()
            except Exception as exc:  # pragma: no cover - defensive logging
                logger.debug("Unable to read %s cache for creators: %s", model_type, exc)
                continue
            raw_data = getattr(cache, "raw_data", []) or []
            entries_by_type[model_type] = raw_data
            version_parts.append(
                (
                    model_type,
                    int(getattr(scanner, "cache_version", 0) or 0),
                    len(raw_data),
                )
            )

        key = tuple(version_parts)
        if self._creator_index_key == key and self._creator_index_cache is not None:
            return self._creator_index_cache

        index = self._build_creator_index(entries_by_type)
        self._creator_index_key = key
        self._creator_index_cache = index
        self._creator_image_cache.clear()
        return index

    async def get_creators(self, request: web.Request) -> web.Response:
        """Return library creators for the model-detail creator picker.

        Query parameters:
            query: case-insensitive substring filter (optional)
            limit: page size, default 8, capped at 50

        The response is ``{"success": true, "creators": [...], "total": N}``
        where each creator is ``{"username": str, "model_count": int}``.
        """
        try:
            query = request.query.get("query", "")
            if not isinstance(query, str):
                query = ""
            raw_limit = request.query.get("limit", "8")
            try:
                limit = int(raw_limit)
            except (TypeError, ValueError):
                limit = 8
            limit = max(1, min(limit, 50))

            index = await self._get_creator_index()
            ranked = self._rank_creators(index, query)
            page = ranked[:limit]
            self._enrich_creator_images(page)
            public_creators = [
                {
                    key: value
                    for key, value in creator.items()
                    if not key.startswith("_")
                }
                for creator in page
            ]
            return web.json_response(
                {
                    "success": True,
                    "creators": public_creators,
                    "total": len(ranked),
                    # Unfiltered library size, used by the chip's "N in
                    # library" label while a query is active.
                    "library_total": len(index),
                }
            )
        except Exception as exc:
            logger.error("Error retrieving creators: %s", exc, exc_info=True)
            return web.json_response(
                {"success": False, "error": str(exc)},
                status=500,
            )


    @staticmethod
    def _with_downloaded_flag(versions: list[dict[str, Any]]) -> list[dict[str, Any]]:
        enriched: list[dict[str, Any]] = []
        for version in versions:
            entry = dict(version)
            entry.setdefault("hasBeenDownloaded", True)
            enriched.append(entry)
        return enriched

    @staticmethod
    async def _get_downloaded_files(
        scanner: Any, model_version_id: int
    ) -> list[dict[str, Any]]:
        """Return per-file downloaded state for a version in the library.

        This handler has no CivitAI version payload, so the remote file list
        is taken from the local entries' cached ``civitai`` metadata (the
        full version payload persisted at download time, see
        ``BaseModelMetadata.from_civitai_info``) and matched with the same
        D2 rule used by ``get_civitai_versions`` (#1058). Local entries that
        cannot be matched to a known remote file (e.g. missing metadata or
        renamed files) are still reported with ``fileId`` set to None.
        Returns ``[{fileId, fileName, filePath}]``.
        """
        try:
            cache = await scanner.get_cached_data()
        except Exception:  # pragma: no cover - defensive fallback
            logger.debug(
                "Failed to read cache for downloaded files of version %s",
                model_version_id,
                exc_info=True,
            )
            return []

        files_getter = getattr(cache, "get_files_by_version_id", None)
        local_entries = files_getter(model_version_id) if files_getter else []
        if not local_entries:
            return []

        version_payload: Mapping[str, Any] = {}
        for entry in local_entries:
            civitai = entry.get("civitai") if isinstance(entry, Mapping) else None
            if isinstance(civitai, Mapping) and isinstance(civitai.get("files"), list):
                version_payload = civitai
                break

        downloaded = ModelCivitaiHandler._match_downloaded_files(
            version_payload, local_entries
        )

        # Surface local files that D2 could not map to a known remote file
        matched_paths = {item.get("filePath") for item in downloaded}
        for entry in local_entries:
            if not isinstance(entry, Mapping):
                continue
            if entry.get("file_path") in matched_paths:
                continue
            downloaded.append(
                {
                    "fileId": None,
                    "fileName": entry.get("file_name"),
                    "filePath": entry.get("file_path"),
                }
            )
        return downloaded

    async def check_model_exists(self, request: web.Request) -> web.Response:
        try:
            model_id_str = request.query.get("modelId")
            model_version_id_str = request.query.get("modelVersionId")
            if not model_id_str:
                return web.json_response(
                    {"success": False, "error": "Missing required parameter: modelId"},
                    status=400,
                )
            try:
                model_id = int(model_id_str)
            except ValueError:
                return web.json_response(
                    {"success": False, "error": "Parameter modelId must be an integer"},
                    status=400,
                )

            lora_scanner = await self._service_registry.get_lora_scanner()
            checkpoint_scanner = await self._service_registry.get_checkpoint_scanner()
            embedding_scanner = await self._service_registry.get_embedding_scanner()
            # Opt-in: probe the other / workflow scanners only while their
            # features are enabled, so disabled behaviour stays byte-identical
            # to the legacy one.
            other_scanner = None
            if get_settings_manager().is_other_models_enabled():
                other_scanner = await self._service_registry.get_other_scanner()
            workflow_scanner = None
            if get_settings_manager().is_workflows_enabled():
                workflow_scanner = await self._service_registry.get_workflow_scanner()

            if model_version_id_str:
                try:
                    model_version_id = int(model_version_id_str)
                except ValueError:
                    return web.json_response(
                        {
                            "success": False,
                            "error": "Parameter modelVersionId must be an integer",
                        },
                        status=400,
                    )

                exists = False
                model_type = None
                matched_scanner = None
                if await lora_scanner.check_model_version_exists(model_version_id):
                    exists = True
                    model_type = "lora"
                    matched_scanner = lora_scanner
                elif (
                    checkpoint_scanner
                    and await checkpoint_scanner.check_model_version_exists(
                        model_version_id
                    )
                ):
                    exists = True
                    model_type = "checkpoint"
                    matched_scanner = checkpoint_scanner
                elif (
                    embedding_scanner
                    and await embedding_scanner.check_model_version_exists(
                        model_version_id
                    )
                ):
                    exists = True
                    model_type = "embedding"
                    matched_scanner = embedding_scanner
                elif (
                    other_scanner
                    and await other_scanner.check_model_version_exists(model_version_id)
                ):
                    exists = True
                    model_type = "other"
                    matched_scanner = other_scanner
                elif (
                    workflow_scanner
                    and await workflow_scanner.check_model_version_exists(
                        model_version_id
                    )
                ):
                    exists = True
                    model_type = "workflow"
                    matched_scanner = workflow_scanner

                if exists:
                    return web.json_response(
                        {
                            "success": True,
                            "exists": True,
                            "modelType": model_type,
                            "hasBeenDownloaded": False,
                            "downloadedFiles": await self._get_downloaded_files(
                                matched_scanner, model_version_id
                            ),
                        }
                    )

                history_service = await self._get_download_history_service()
                has_been_downloaded = False
                history_type = None
                for candidate_type in (
                    "lora",
                    "checkpoint",
                    "embedding",
                    "other",
                    "workflow",
                ):
                    if await history_service.has_been_downloaded(
                        candidate_type,
                        model_version_id,
                    ):
                        has_been_downloaded = True
                        history_type = candidate_type
                        break

                return web.json_response(
                    {
                        "success": True,
                        "exists": False,
                        "modelType": history_type,
                        "hasBeenDownloaded": has_been_downloaded,
                        "downloadedFiles": [],
                    }
                )

            lora_versions = await lora_scanner.get_model_versions_by_id(model_id)
            checkpoint_versions = []
            embedding_versions = []
            other_versions = []
            workflow_versions = []
            if not lora_versions and checkpoint_scanner:
                checkpoint_versions = await checkpoint_scanner.get_model_versions_by_id(
                    model_id
                )
            if not lora_versions and not checkpoint_versions and embedding_scanner:
                embedding_versions = await embedding_scanner.get_model_versions_by_id(
                    model_id
                )
            if (
                not lora_versions
                and not checkpoint_versions
                and not embedding_versions
                and other_scanner
            ):
                other_versions = await other_scanner.get_model_versions_by_id(model_id)
            if (
                not lora_versions
                and not checkpoint_versions
                and not embedding_versions
                and not other_versions
                and workflow_scanner
            ):
                workflow_versions = await workflow_scanner.get_model_versions_by_id(
                    model_id
                )

            model_type = None
            versions = []
            downloaded_version_ids = []
            if lora_versions:
                return web.json_response(
                    {
                        "success": True,
                        "modelType": "lora",
                        "versions": self._with_downloaded_flag(lora_versions),
                        "downloadedVersionIds": [],
                    }
                )
            if checkpoint_versions:
                return web.json_response(
                    {
                        "success": True,
                        "modelType": "checkpoint",
                        "versions": self._with_downloaded_flag(checkpoint_versions),
                        "downloadedVersionIds": [],
                    }
                )
            if embedding_versions:
                return web.json_response(
                    {
                        "success": True,
                        "modelType": "embedding",
                        "versions": self._with_downloaded_flag(embedding_versions),
                        "downloadedVersionIds": [],
                    }
                )
            if other_versions:
                return web.json_response(
                    {
                        "success": True,
                        "modelType": "other",
                        "versions": self._with_downloaded_flag(other_versions),
                        "downloadedVersionIds": [],
                    }
                )
            if workflow_versions:
                return web.json_response(
                    {
                        "success": True,
                        "modelType": "workflow",
                        "versions": self._with_downloaded_flag(workflow_versions),
                        "downloadedVersionIds": [],
                    }
                )

            history_service = await self._get_download_history_service()
            for candidate_type in (
                "lora",
                "checkpoint",
                "embedding",
                "other",
                "workflow",
            ):
                candidate_downloaded_version_ids = (
                    await history_service.get_downloaded_version_ids(
                        candidate_type,
                        model_id,
                    )
                )
                if candidate_downloaded_version_ids:
                    model_type = candidate_type
                    downloaded_version_ids = candidate_downloaded_version_ids
                    break

            return web.json_response(
                {
                    "success": True,
                    "modelType": model_type,
                    "versions": versions,
                    "downloadedVersionIds": downloaded_version_ids,
                }
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to check model existence: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def check_models_exist(self, request: web.Request) -> web.Response:
        try:
            model_ids_raw = request.query.get("modelIds", "")
            if not model_ids_raw:
                return web.json_response(
                    {"success": True, "results": []}
                )

            raw_ids = model_ids_raw.split(",")
            seen: set[int] = set()
            model_ids: list[int] = []
            for raw in raw_ids:
                stripped = raw.strip()
                if not stripped:
                    continue
                try:
                    mid = int(stripped)
                except ValueError:
                    continue
                if mid not in seen:
                    seen.add(mid)
                    model_ids.append(mid)

            if not model_ids:
                return web.json_response(
                    {"success": True, "results": []}
                )

            lora_scanner = await self._service_registry.get_lora_scanner()
            checkpoint_scanner = await self._service_registry.get_checkpoint_scanner()
            embedding_scanner = await self._service_registry.get_embedding_scanner()
            # Opt-in: keep the other / workflow probes last so model cards for
            # lora / checkpoint / embedding ids are unaffected by the extra
            # scanners.
            other_scanner = None
            if get_settings_manager().is_other_models_enabled():
                other_scanner = await self._service_registry.get_other_scanner()
            workflow_scanner = None
            if get_settings_manager().is_workflows_enabled():
                workflow_scanner = await self._service_registry.get_workflow_scanner()

            results: list[dict[str, Any]] = []
            for model_id in model_ids:
                lora_versions = await lora_scanner.get_model_versions_by_id(model_id)
                if lora_versions:
                    results.append({
                        "modelId": model_id,
                        "modelType": "lora",
                        "versions": self._with_downloaded_flag(lora_versions),
                        "downloadedVersionIds": [],
                    })
                    continue

                if checkpoint_scanner:
                    checkpoint_versions = await checkpoint_scanner.get_model_versions_by_id(model_id)
                    if checkpoint_versions:
                        results.append({
                            "modelId": model_id,
                            "modelType": "checkpoint",
                            "versions": self._with_downloaded_flag(checkpoint_versions),
                            "downloadedVersionIds": [],
                        })
                        continue

                if embedding_scanner:
                    embedding_versions = await embedding_scanner.get_model_versions_by_id(model_id)
                    if embedding_versions:
                        results.append({
                            "modelId": model_id,
                            "modelType": "embedding",
                            "versions": self._with_downloaded_flag(embedding_versions),
                            "downloadedVersionIds": [],
                        })
                        continue

                if other_scanner:
                    other_versions = await other_scanner.get_model_versions_by_id(model_id)
                    if other_versions:
                        results.append({
                            "modelId": model_id,
                            "modelType": "other",
                            "versions": self._with_downloaded_flag(other_versions),
                            "downloadedVersionIds": [],
                        })
                        continue

                if workflow_scanner:
                    workflow_versions = await workflow_scanner.get_model_versions_by_id(model_id)
                    if workflow_versions:
                        results.append({
                            "modelId": model_id,
                            "modelType": "workflow",
                            "versions": self._with_downloaded_flag(workflow_versions),
                            "downloadedVersionIds": [],
                        })
                        continue

                results.append({
                    "modelId": model_id,
                    "modelType": None,
                    "versions": [],
                    "downloadedVersionIds": [],
                })

            return web.json_response(
                {"success": True, "results": results}
            )
        except Exception as exc:
            logger.error("Failed to check models existence: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_model_version_download_status(
        self, request: web.Request
    ) -> web.Response:
        try:
            model_type, _ = await self._get_scanner_for_type(request.query.get("modelType"))
            if not model_type:
                return web.json_response(
                    {"success": False, "error": "Parameter modelType is required"},
                    status=400,
                )

            model_version_id_str = request.query.get("modelVersionId")
            if not model_version_id_str:
                return web.json_response(
                    {"success": False, "error": "Missing required parameter: modelVersionId"},
                    status=400,
                )
            try:
                model_version_id = int(model_version_id_str)
            except ValueError:
                return web.json_response(
                    {"success": False, "error": "Parameter modelVersionId must be an integer"},
                    status=400,
                )

            history_service = await self._get_download_history_service()
            return web.json_response(
                {
                    "success": True,
                    "modelType": model_type,
                    "modelVersionId": model_version_id,
                    "hasBeenDownloaded": await history_service.has_been_downloaded(
                        model_type,
                        model_version_id,
                    ),
                }
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error(
                "Failed to get model version download status: %s",
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def set_model_version_download_status(
        self, request: web.Request
    ) -> web.Response:
        try:
            if request.method == "GET":
                data = request.query
            else:
                data = await request.json()
            model_type, _ = await self._get_scanner_for_type(data.get("modelType"))
            if not model_type:
                return web.json_response(
                    {"success": False, "error": "Parameter modelType is required"},
                    status=400,
                )

            try:
                model_version_id = int(data.get("modelVersionId"))  # pyright: ignore[reportArgumentType]
            except (TypeError, ValueError):
                return web.json_response(
                    {"success": False, "error": "Parameter modelVersionId must be an integer"},
                    status=400,
                )

            downloaded = data.get("downloaded")
            if isinstance(downloaded, str):
                normalized_downloaded = downloaded.strip().lower()
                if normalized_downloaded in {"true", "1"}:
                    downloaded = True
                elif normalized_downloaded in {"false", "0"}:
                    downloaded = False

            if not isinstance(downloaded, bool):
                return web.json_response(
                    {"success": False, "error": "Parameter downloaded must be a boolean"},
                    status=400,
                )

            history_service = await self._get_download_history_service()
            if downloaded:
                model_id = data.get("modelId")
                file_path = data.get("filePath")
                await history_service.mark_downloaded(
                    model_type,
                    model_version_id,
                    model_id=model_id,
                    source="manual",
                    file_path=file_path if isinstance(file_path, str) else None,
                )
            else:
                await history_service.mark_as_deleted(model_type, model_version_id)

            return web.json_response(
                {
                    "success": True,
                    "modelType": model_type,
                    "modelVersionId": model_version_id,
                    "hasBeenDownloaded": downloaded,
                }
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error(
                "Failed to set model version download status: %s",
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def delete_model_version(self, request: web.Request) -> web.Response:
        try:
            model_version_id_str = request.query.get("modelVersionId")
            if not model_version_id_str:
                return web.json_response(
                    {"success": False, "error": "Missing required parameter: modelVersionId"},
                    status=400,
                )
            try:
                model_version_id = int(model_version_id_str)
            except ValueError:
                return web.json_response(
                    {"success": False, "error": "Parameter modelVersionId must be an integer"},
                    status=400,
                )

            lora_scanner = await self._service_registry.get_lora_scanner()
            checkpoint_scanner = await self._service_registry.get_checkpoint_scanner()
            embedding_scanner = await self._service_registry.get_embedding_scanner()

            found_type = None
            found_cache = None
            entries: list = []

            for model_type, scanner in (
                ("lora", lora_scanner),
                ("checkpoint", checkpoint_scanner),
                ("embedding", embedding_scanner),
            ):
                cache = await scanner.get_cached_data()
                if cache and model_version_id in cache.version_index:
                    found_type = model_type
                    found_cache = cache
                    # A version can have several local files (#1058); collect
                    # them all so the delete below covers every file.
                    files_getter = getattr(cache, "get_files_by_version_id", None)
                    if files_getter is not None:
                        entries = files_getter(model_version_id)
                    else:
                        entries = [cache.version_index[model_version_id]]
                    break

            file_paths = [
                entry.get("file_path")
                for entry in entries
                if isinstance(entry, dict) and entry.get("file_path")
            ]

            if not file_paths:
                return web.json_response(
                    {"success": False, "error": "Model version not found in any scanner cache"},
                    status=404,
                )

            for file_path in file_paths:
                target_dir = os.path.dirname(file_path)
                base_name = os.path.basename(file_path)
                file_name, extension = os.path.splitext(base_name)
                await delete_model_artifacts(target_dir, file_name, main_extension=extension)

            if found_cache:
                removed_paths = set(file_paths)
                found_cache.raw_data = [
                    item
                    for item in found_cache.raw_data
                    if item.get("file_path") not in removed_paths
                ]
                rebuild = getattr(found_cache, "rebuild_version_index", None)
                if rebuild is not None:
                    rebuild()
                await found_cache.resort()

            scanner_map = {
                "lora": lora_scanner,
                "checkpoint": checkpoint_scanner,
                "embedding": embedding_scanner,
            }
            scanner = scanner_map.get(found_type or "")
            if scanner:
                scanner.bump_cache_version()
                persist: Any = getattr(scanner, "_persist_current_cache", None)
                if persist:
                    await persist()

            history_service = await self._get_download_history_service()
            await history_service.mark_as_deleted(found_type, model_version_id)

            return web.json_response(
                {
                    "success": True,
                    "modelType": found_type,
                    "modelVersionId": model_version_id,
                    "deletedFiles": len(file_paths),
                }
            )
        except Exception as exc:
            logger.error(
                "Failed to delete model version: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_model_versions_status(self, request: web.Request) -> web.Response:
        try:
            model_id_str = request.query.get("modelId")
            if not model_id_str:
                return web.json_response(
                    {"success": False, "error": "Missing required parameter: modelId"},
                    status=400,
                )
            try:
                model_id = int(model_id_str)
            except ValueError:
                return web.json_response(
                    {"success": False, "error": "Parameter modelId must be an integer"},
                    status=400,
                )

            metadata_provider = await self._metadata_provider_factory()
            if not metadata_provider:
                return web.json_response(
                    {"success": False, "error": "Metadata provider not available"},
                    status=503,
                )

            try:
                response = await metadata_provider.get_model_versions(model_id)
            except ResourceNotFoundError as exc:
                return web.json_response(
                    {"success": False, "error": str(exc) or "Model not found"},
                    status=404,
                )
            if not response or not response.get("modelVersions"):
                return web.json_response(
                    {"success": False, "error": "Model not found"}, status=404
                )

            versions = response.get("modelVersions", [])
            model_name = response.get("name", "")
            model_type = response.get("type", "").lower()

            normalized_type, scanner = await self._get_scanner_for_type(model_type)
            if not normalized_type:
                # The lookup cannot be served as a fully interactive list. Three
                # cases share this branch: a CivitAI type with no scanner at all
                # (Wildcards, Hypernetwork, Poses, AestheticGradient), an
                # Other-model type while its opt-in master switch is off, and a
                # Workflow type while Workflow management is off. Answer 200 with
                # the CivitAI list marked read-only plus a machine-readable
                # reason, so clients can still show the versions and explain why
                # the actions are missing. Legacy clients keep working: they only
                # read `success`/`versions`.
                normalized_opt_in_type = self._normalize_model_type(model_type)
                if normalized_opt_in_type == "other":
                    reason = "other_models_disabled"
                elif normalized_opt_in_type == "workflow":
                    reason = "workflows_disabled"
                else:
                    reason = "model_type_unsupported"
                return web.json_response(
                    {
                        "success": True,
                        "modelId": model_id,
                        "modelName": model_name,
                        "modelType": model_type,
                        "supported": False,
                        "reason": reason,
                        "versions": [
                            {
                                "id": version.get("id"),
                                "name": version.get("name", ""),
                                "thumbnailUrl": version.get("images")[0]["url"]
                                if version.get("images")
                                else None,
                                "inLibrary": False,
                                "hasBeenDownloaded": False,
                            }
                            for version in versions
                        ],
                    }
                )

            if not scanner:
                return web.json_response(
                    {
                        "success": False,
                        "error": f'Scanner for type "{normalized_type}" is not available',
                    },
                    status=503,
                )

            history_service = await self._get_download_history_service()
            local_versions = await scanner.get_model_versions_by_id(model_id)
            local_version_ids = {version["versionId"] for version in local_versions}
            downloaded_version_ids = await history_service.get_downloaded_version_ids(
                normalized_type,
                model_id,
            )
            downloaded_version_id_set = set(downloaded_version_ids)

            enriched_versions = []
            for version in versions:
                version_id = version.get("id")
                enriched_versions.append(
                    {
                        "id": version_id,
                        "name": version.get("name", ""),
                        "thumbnailUrl": version.get("images")[0]["url"]
                        if version.get("images")
                        else None,
                        "inLibrary": version_id in local_version_ids,
                        "hasBeenDownloaded": version_id in downloaded_version_id_set,
                    }
                )

            return web.json_response(
                {
                    "success": True,
                    "modelId": model_id,
                    "modelName": model_name,
                    "modelType": model_type,
                    "supported": True,
                    "versions": enriched_versions,
                }
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to get model versions status: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_civitai_user_models(self, request: web.Request) -> web.Response:
        try:
            username = request.query.get("username")
            if not username:
                return web.json_response(
                    {"success": False, "error": "Missing required parameter: username"},
                    status=400,
                )

            cursor = request.query.get("cursor")

            metadata_provider = await self._metadata_provider_factory()
            if not metadata_provider:
                return web.json_response(
                    {"success": False, "error": "Metadata provider not available"},
                    status=503,
                )

            try:
                result = await metadata_provider.get_user_models(username, cursor)
            except NotImplementedError:
                return web.json_response(
                    {
                        "success": False,
                        "error": "Metadata provider does not support user model queries",
                    },
                    status=501,
                )

            if result is None:
                return web.json_response(
                    {"success": False, "error": "Failed to fetch user models"},
                    status=502,
                )

            if isinstance(result, dict):
                models = result.get("items")
                next_cursor = result.get("nextCursor")
            else:
                # Defensive: tolerate providers that still return a raw list
                models = result
                next_cursor = None

            if not isinstance(models, list):
                models = []
            if next_cursor is not None and not isinstance(next_cursor, str):
                next_cursor = str(next_cursor)

            estimated_total = None
            if cursor is None:
                get_count = getattr(metadata_provider, "get_creator_model_count", None)
                if get_count is not None:
                    try:
                        estimated_total = await get_count(username)
                    except Exception:  # best-effort only
                        estimated_total = None
                if not isinstance(estimated_total, int):
                    estimated_total = None

            lora_scanner = await self._service_registry.get_lora_scanner()
            checkpoint_scanner = await self._service_registry.get_checkpoint_scanner()
            embedding_scanner = await self._service_registry.get_embedding_scanner()

            normalized_allowed_types = {
                model_type.lower() for model_type in CIVITAI_USER_MODEL_TYPES
            }
            lora_type_aliases = {model_type.lower() for model_type in VALID_LORA_TYPES}
            other_type_aliases = {
                model_type.lower() for model_type in VALID_OTHER_CIVITAI_TYPES
            }

            # Acquire the other scanner lazily so adapters without it only
            # fail when the payload actually contains other-type models.
            # While the opt-in feature is off the scanner still exists (its
            # cache is empty), so other types simply report inLibrary=False.
            needs_other_scanner = any(
                isinstance(model, dict)
                and str(model.get("type", "")).lower() in other_type_aliases
                for model in models
            )
            other_scanner = None
            if needs_other_scanner:
                other_scanner = await self._service_registry.get_other_scanner()

            type_scanner_map: Dict[str, Any] = {
                **{alias: lora_scanner for alias in lora_type_aliases},
                "checkpoint": checkpoint_scanner,
                "textualinversion": embedding_scanner,
            }
            if other_scanner is not None:
                type_scanner_map.update(
                    {alias: other_scanner for alias in other_type_aliases}
                )

            versions: list[dict[str, Any]] = []
            history_service = await self._get_download_history_service()
            model_ids: list[int] = []
            model_count = 0
            for model in models:
                try:
                    model_ids.append(int(model.get("id")))
                except (TypeError, ValueError):
                    continue

            lora_downloaded = await history_service.get_downloaded_version_ids_bulk(
                "lora",
                model_ids,
            )
            checkpoint_downloaded = await history_service.get_downloaded_version_ids_bulk(
                "checkpoint",
                model_ids,
            )
            embedding_downloaded = await history_service.get_downloaded_version_ids_bulk(
                "embedding",
                model_ids,
            )
            other_downloaded = await history_service.get_downloaded_version_ids_bulk(
                "other",
                model_ids,
            )
            downloaded_version_map: Dict[str, Dict[int, set[int]]] = {
                "lora": lora_downloaded,
                "locon": lora_downloaded,
                "dora": lora_downloaded,
                "checkpoint": checkpoint_downloaded,
                "textualinversion": embedding_downloaded,
                **{alias: other_downloaded for alias in VALID_OTHER_CIVITAI_TYPES},
            }
            for model in models:
                if not isinstance(model, dict):
                    continue

                model_type = str(model.get("type", "")).lower()
                if model_type not in normalized_allowed_types:
                    continue

                model_count += 1

                scanner = type_scanner_map.get(model_type)
                if scanner is None:
                    return web.json_response(
                        {
                            "success": False,
                            "error": f'Scanner for type "{model_type}" is not available',
                        },
                        status=503,
                    )

                tags_value = model.get("tags")
                tags = tags_value if isinstance(tags_value, list) else []
                model_id = model.get("id")
                if model_id is None:
                    continue
                try:
                    model_id_int = int(model_id)
                except (TypeError, ValueError):
                    continue
                model_name = model.get("name", "")

                versions_data = model.get("modelVersions")
                if not isinstance(versions_data, list):
                    continue

                for version in versions_data:
                    if not isinstance(version, dict):
                        continue

                    version_id = version.get("id")
                    if version_id is None:
                        continue
                    try:
                        version_id_int = int(version_id)
                    except (TypeError, ValueError):
                        continue

                    images = version.get("images") or []
                    thumbnail_url = None
                    if images and isinstance(images, list):
                        first_image = images[0]
                        if isinstance(first_image, dict):
                            raw_url = first_image.get("url")
                            media_type = first_image.get("type")
                            rewritten_url, _ = rewrite_preview_url(raw_url, media_type)
                            thumbnail_url = rewritten_url

                    in_library = await scanner.check_model_version_exists(
                        version_id_int
                    )
                    downloaded_versions = downloaded_version_map.get(model_type, {})
                    downloaded_version_ids = downloaded_versions.get(model_id_int, set())

                    versions.append(
                        {
                            "modelId": model_id_int,
                            "versionId": version_id_int,
                            "modelName": model_name,
                            "versionName": version.get("name", ""),
                            "type": model.get("type"),
                            "tags": tags,
                            "baseModel": version.get("baseModel"),
                            "thumbnailUrl": thumbnail_url,
                            "inLibrary": in_library,
                            "hasBeenDownloaded": version_id_int in downloaded_version_ids,
                        }
                    )

            return web.json_response(
                {
                    "success": True,
                    "username": username,
                    "versions": versions,
                    "modelCount": model_count,
                    "nextCursor": next_cursor,
                    "hasMore": next_cursor is not None,
                    "estimatedTotal": estimated_total,
                }
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to get Civitai user models: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class MetadataArchiveHandler:
    def __init__(
        self,
        *,
        metadata_archive_manager_factory: Callable[
            [], Awaitable[MetadataArchiveManagerProtocol]
        ] = get_metadata_archive_manager,
        settings_service=None,
        metadata_provider_updater: Callable[
            [], Awaitable[Any]
        ] = update_metadata_providers,
    ) -> None:
        self._metadata_archive_manager_factory = metadata_archive_manager_factory
        self._settings = settings_service or get_settings_manager()
        self._metadata_provider_updater = metadata_provider_updater

    async def download_metadata_archive(self, request: web.Request) -> web.Response:
        try:
            archive_manager = await self._metadata_archive_manager_factory()
            download_id = request.query.get("download_id")

            def progress_callback(stage: str, message: str) -> None:
                data = {
                    "stage": stage,
                    "message": message,
                    "type": "metadata_archive_download",
                }
                if download_id:
                    asyncio.create_task(
                        ws_manager.broadcast_download_progress(download_id, data)
                    )
                else:
                    asyncio.create_task(ws_manager.broadcast(data))

            success = await archive_manager.download_and_extract_database(
                progress_callback
            )
            if success:
                self._settings.set("enable_metadata_archive_db", True)
                await self._metadata_provider_updater()
                return web.json_response(
                    {
                        "success": True,
                        "message": "Metadata archive database downloaded and extracted successfully",
                    }
                )
            return web.json_response(
                {
                    "success": False,
                    "error": "Failed to download and extract metadata archive database",
                },
                status=500,
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Error downloading metadata archive: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def remove_metadata_archive(self, request: web.Request) -> web.Response:
        try:
            archive_manager = await self._metadata_archive_manager_factory()
            success = await archive_manager.remove_database()
            if success:
                self._settings.set("enable_metadata_archive_db", False)
                await self._metadata_provider_updater()
                return web.json_response(
                    {
                        "success": True,
                        "message": "Metadata archive database removed successfully",
                    }
                )
            return web.json_response(
                {
                    "success": False,
                    "error": "Failed to remove metadata archive database",
                },
                status=500,
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Error removing metadata archive: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_metadata_archive_status(self, request: web.Request) -> web.Response:
        try:
            archive_manager = await self._metadata_archive_manager_factory()
            is_available = archive_manager.is_database_available()
            is_enabled = self._settings.get("enable_metadata_archive_db", False)
            db_size = 0
            if is_available:
                db_path = archive_manager.get_database_path()
                if db_path and os.path.exists(db_path):
                    db_size = os.path.getsize(db_path)
            return web.json_response(
                {
                    "success": True,
                    "isAvailable": is_available,
                    "isEnabled": is_enabled,
                    "databaseSize": db_size,
                    "databasePath": archive_manager.get_database_path()
                    if is_available
                    else None,
                }
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error(
                "Error getting metadata archive status: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class BackupHandler:
    """Handler for user-state backup export/import."""

    def __init__(
        self,
        *,
        backup_service_factory: Callable[[], Awaitable[BackupServiceProtocol]] = ServiceRegistry.get_backup_service,
    ) -> None:
        self._backup_service_factory = backup_service_factory

    async def get_backup_status(self, request: web.Request) -> web.Response:
        try:
            service = await self._backup_service_factory()
            return web.json_response(
                {
                    "success": True,
                    "status": service.get_status(),
                    "snapshots": service.get_available_snapshots(),
                }
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Error getting backup status: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def export_backup(self, request: web.Request) -> web.Response:
        try:
            service = await self._backup_service_factory()
            result = await service.create_snapshot(snapshot_type="manual", persist=False)
            headers = {
                "Content-Type": "application/zip",
                "Content-Disposition": f'attachment; filename="{result["archive_name"]}"',
            }
            return web.Response(body=result["archive_bytes"], headers=headers)
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Error exporting backup: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def import_backup(self, request: web.Request) -> web.Response:
        temp_path: str | None = None
        try:
            fd, temp_path = tempfile.mkstemp(
                suffix=".zip", prefix="lora-manager-backup-"
            )
            os.close(fd)

            if request.content_type.startswith("multipart/"):
                reader = await request.multipart()
                field: Any = await reader.next()
                uploaded = False
                while field is not None:
                    if getattr(field, "filename", None):
                        with open(temp_path, "wb") as handle:
                            while True:
                                chunk = await field.read_chunk()
                                if not chunk:
                                    break
                                handle.write(chunk)
                        uploaded = True
                        break
                    field = await reader.next()
                if not uploaded:
                    return web.json_response(
                        {"success": False, "error": "Missing backup archive"},
                        status=400,
                    )
            else:
                body = await request.read()
                if not body:
                    return web.json_response(
                        {"success": False, "error": "Missing backup archive"},
                        status=400,
                    )
                with open(temp_path, "wb") as handle:
                    handle.write(body)

            if not temp_path or not os.path.exists(temp_path) or os.path.getsize(temp_path) == 0:
                return web.json_response(
                    {"success": False, "error": "Missing backup archive"},
                    status=400,
                )

            service = await self._backup_service_factory()
            result = await service.restore_snapshot(temp_path)
            return web.json_response({"success": True, **result})
        except (ValueError, zipfile.BadZipFile) as exc:
            logger.error("Error importing backup: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=400)
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Error importing backup: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)
        finally:
            if temp_path and os.path.exists(temp_path):
                with contextlib.suppress(OSError):
                    os.remove(temp_path)


class FileSystemHandler:
    def __init__(self, settings_service=None) -> None:
        self._settings = settings_service or get_settings_manager()

    async def _open_path(self, path: str) -> web.Response:
        path = os.path.abspath(path)
        if not os.path.isdir(path):
            return web.json_response(
                {"success": False, "error": "Folder does not exist"},
                status=404,
            )

        if os.name == "nt":
            subprocess.Popen(["explorer", path])
        elif os.name == "posix":
            if _is_docker():
                return web.json_response(
                    {
                        "success": True,
                        "message": "Running in Docker: Path available for copying",
                        "path": path,
                        "mode": "clipboard",
                    }
                )
            if _is_wsl():
                windows_path = _wsl_to_windows_path(path)
                if windows_path:
                    subprocess.Popen(["explorer.exe", windows_path])
                else:
                    logger.error(
                        "Failed to convert WSL path to Windows path: %s", path
                    )
                    return web.json_response(
                        {
                            "success": False,
                            "error": "Failed to open folder location: path conversion error",
                        },
                        status=500,
                    )
            elif sys.platform == "darwin":
                subprocess.Popen(["open", path])
            else:
                if not _has_gui_display():
                    # Headless/SSH session: xdg-open cannot open a file
                    # manager, so hand the path to the browser for copying
                    # instead of reporting a success that never happened.
                    return web.json_response(
                        {
                            "success": True,
                            "message": "Headless session: path available for copying",
                            "path": path,
                            "mode": "clipboard",
                        }
                    )
                subprocess.Popen(["xdg-open", path])

        return web.json_response(
            {"success": True, "message": f"Opened folder: {path}", "path": path}
        )

    async def _reveal_file(self, file_path: str) -> web.Response:
        """Open the platform file manager with ``file_path`` selected."""
        if os.name == "nt":
            subprocess.Popen(["explorer", "/select,", file_path])
        elif os.name == "posix":
            if _is_docker():
                return web.json_response(
                    {
                        "success": True,
                        "message": "Running in Docker: Path available for copying",
                        "path": file_path,
                        "mode": "clipboard",
                    }
                )
            elif _is_wsl():
                windows_path = _wsl_to_windows_path(file_path)
                if windows_path:
                    subprocess.Popen(["explorer.exe", "/select,", windows_path])
                else:
                    logger.error(
                        "Failed to convert WSL path to Windows path: %s", file_path
                    )
                    return web.json_response(
                        {
                            "success": False,
                            "error": "Failed to open file location: path conversion error",
                        },
                        status=500,
                    )
            elif sys.platform == "darwin":
                subprocess.Popen(["open", "-R", file_path])
            else:
                if not _has_gui_display():
                    # Headless/SSH session: no file manager to open, so
                    # hand the path to the browser for copying instead
                    # of reporting a success that never happened.
                    return web.json_response(
                        {
                            "success": True,
                            "message": "Headless session: path available for copying",
                            "path": file_path,
                            "mode": "clipboard",
                        }
                    )
                selected = _select_in_linux_file_manager(file_path)
                if not selected:
                    folder = os.path.dirname(file_path)
                    subprocess.Popen(["xdg-open", folder])

        return web.json_response(
            {
                "success": True,
                "message": f"Opened folder and selected file: {file_path}",
                "path": file_path,
            }
        )

    async def open_file_location(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_path = data.get("file_path")
            if not file_path:
                return web.json_response(
                    {"success": False, "error": "Missing file_path parameter"},
                    status=400,
                )
            file_path = os.path.abspath(file_path)
            if not os.path.isfile(file_path):
                return web.json_response(
                    {"success": False, "error": "File does not exist"}, status=404
                )

            return await self._reveal_file(file_path)
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to open file location: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def open_model_sidecar_location(self, request: web.Request) -> web.Response:
        """Reveal the model's ``.metadata.json`` sidecar in the file manager.

        Sidecar/preview path derivation must go through
        :mod:`py.utils.sidecar_paths` so centralized storage mode resolves to
        the mirror tree.  When the sidecar has not been written yet, the
        containing sidecar directory is opened instead.
        """
        try:
            data = await request.json()
            file_path = data.get("file_path")
            if not file_path:
                return web.json_response(
                    {"success": False, "error": "Missing file_path parameter"},
                    status=400,
                )
            file_path = os.path.abspath(file_path)
            if not os.path.isfile(file_path):
                return web.json_response(
                    {"success": False, "error": "File does not exist"}, status=404
                )

            metadata_path = get_metadata_path(file_path)
            if os.path.isfile(metadata_path):
                return await self._reveal_file(metadata_path)

            sidecar_dir = get_sidecar_dir(file_path)
            if os.path.isdir(sidecar_dir):
                return await self._open_path(sidecar_dir)

            return web.json_response(
                {"success": False, "error": "Sidecar does not exist yet"},
                status=404,
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to open sidecar location: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def open_settings_location(self, request: web.Request) -> web.Response:
        try:
            settings_file = getattr(self._settings, "settings_file", None)
            if not settings_file:
                return web.json_response(
                    {"success": False, "error": "Settings file not found"}, status=404
                )

            settings_file = os.path.abspath(settings_file)
            if not os.path.isfile(settings_file):
                return web.json_response(
                    {"success": False, "error": "Settings file does not exist"},
                    status=404,
                )

            if os.name == "nt":
                subprocess.Popen(["explorer", "/select,", settings_file])
            elif os.name == "posix":
                if _is_docker():
                    return web.json_response(
                        {
                            "success": True,
                            "message": "Running in Docker: Path available for copying",
                            "path": settings_file,
                            "mode": "clipboard",
                        }
                    )
                elif _is_wsl():
                    windows_path = _wsl_to_windows_path(settings_file)
                    if windows_path:
                        subprocess.Popen(["explorer.exe", "/select,", windows_path])
                    else:
                        logger.error(
                            "Failed to convert WSL path to Windows path: %s",
                            settings_file,
                        )
                        return web.json_response(
                            {
                                "success": False,
                                "error": "Failed to open settings location: path conversion error",
                            },
                            status=500,
                        )
                elif sys.platform == "darwin":
                    subprocess.Popen(["open", "-R", settings_file])
                else:
                    folder = os.path.dirname(settings_file)
                    if not _has_gui_display():
                        # Headless/SSH session: xdg-open cannot open a file
                        # manager, so hand the path to the browser for copying
                        # instead of reporting a success that never happened.
                        return web.json_response(
                            {
                                "success": True,
                                "message": "Headless session: path available for copying",
                                "path": settings_file,
                                "mode": "clipboard",
                            }
                        )
                    subprocess.Popen(["xdg-open", folder])

            return web.json_response(
                {"success": True, "message": f"Opened settings folder: {settings_file}"}
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to open settings location: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def open_backup_location(self, request: web.Request) -> web.Response:
        try:
            backup_dir = resolve_backup_dir(self._settings)
            os.makedirs(backup_dir, exist_ok=True)
            return await self._open_path(backup_dir)
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to open backup location: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def open_wildcards_location(self, request: web.Request) -> web.Response:
        try:
            from ...services.wildcard_service import get_wildcards_dir

            wildcards_dir = get_wildcards_dir(create=True)
            return await self._open_path(wildcards_dir)
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to open wildcards location: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def open_sidecar_location(self, request: web.Request) -> web.Response:
        """Open the centralized sidecar storage root in the file manager."""

        try:
            root = get_configured_sidecar_root()
            if not root:
                return web.json_response(
                    {"success": False, "error": "Sidecar storage root is not resolvable"},
                    status=404,
                )
            # Create on demand so the button also works before the first
            # migration/download has materialized the directory.
            os.makedirs(root, exist_ok=True)
            return await self._open_path(root)
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to open sidecar location: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def browse_directory(self, request: web.Request) -> web.Response:
        """Browse a directory for the settings-UI directory picker."""
        try:
            data = await request.json()
            payload, status = browse_directory(data.get("path", ""))
            return web.json_response(payload, status=status)
        except json.JSONDecodeError:
            return web.json_response(
                {"success": False, "error": "Invalid JSON"}, status=400
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to browse directory: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def create_directory(self, request: web.Request) -> web.Response:
        """Create a new subfolder from the settings-UI directory picker."""
        try:
            data = await request.json()
            payload, status = create_directory(
                data.get("path", ""), data.get("name", "")
            )
            return web.json_response(payload, status=status)
        except json.JSONDecodeError:
            return web.json_response(
                {"success": False, "error": "Invalid JSON"}, status=400
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to create directory: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def validate_path(self, request: web.Request) -> web.Response:
        """Validate a filesystem path for the settings UI.

        A well-formed request always returns HTTP 200; invalid paths are
        reported via ``error_code`` in the payload. HTTP 400 is reserved for
        malformed requests (missing path, invalid JSON).
        """
        try:
            data = await request.json()
            raw_path = data.get("path")
            expect = data.get("expect", "directory")

            if not raw_path or not isinstance(raw_path, str):
                return web.json_response(
                    {"success": False, "error": "Missing path parameter"}, status=400
                )

            # Business path convention: abspath only, never realpath.
            path = os.path.abspath(os.path.expanduser(raw_path))

            exists = os.path.exists(path)
            is_directory = os.path.isdir(path) if exists else False
            readable = bool(exists and os.access(path, os.R_OK))
            writable = bool(exists and os.access(path, os.W_OK))

            error_code = None
            if not exists:
                error_code = "path_not_found"
            elif expect == "directory" and not is_directory:
                error_code = "not_a_directory"
            elif expect == "file" and not os.path.isfile(path):
                error_code = "not_a_file"
            elif not readable:
                error_code = "not_readable"
            elif not writable:
                error_code = "not_writable"

            return web.json_response(
                {
                    "success": True,
                    "path": path,
                    "exists": exists,
                    "is_directory": is_directory,
                    "readable": readable,
                    "writable": writable,
                    "error_code": error_code,
                }
            )
        except json.JSONDecodeError:
            return web.json_response(
                {"success": False, "error": "Invalid JSON"}, status=400
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to validate path: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class CustomWordsHandler:
    """Handler for autocomplete via TagFTSIndex."""

    def __init__(self) -> None:
        from ...services.custom_words_service import get_custom_words_service

        self._service = get_custom_words_service()

    async def search_custom_words(self, request: web.Request) -> web.Response:
        """Search custom words with autocomplete.

        Query parameters:
            search: The search term to match against.
            limit: Maximum number of results to return (default: 20).
            offset: Number of results to skip (default: 0).
            category: Optional category filter. Can be:
                - A category name (e.g., "character", "artist", "general")
                - Comma-separated category IDs (e.g., "4,11" for character)
            enriched: If "true", return enriched results with category and post_count
                      even without category filtering.
        """
        try:
            search_term = request.query.get("search", "")
            limit = int(request.query.get("limit", "20"))
            offset = max(0, int(request.query.get("offset", "0")))
            category_param = request.query.get("category", "")
            enriched_param = request.query.get("enriched", "").lower() == "true"

            # Parse category parameter
            categories = None
            if category_param:
                categories = self._parse_category_param(category_param)

            results = self._service.search_words(
                search_term,
                limit,
                offset=offset,
                categories=categories,
                enriched=enriched_param,
            )

            return web.json_response({"success": True, "words": results})
        except Exception as exc:
            logger.error("Error searching custom words: %s", exc, exc_info=True)
            return web.json_response({"error": str(exc)}, status=500)

    def _parse_category_param(self, param: str) -> list[int] | None:
        """Parse category parameter into list of category IDs.

        Args:
            param: Category parameter value (name or comma-separated IDs).

        Returns:
            List of category IDs, or None if parsing fails.
        """
        from ...services.tag_fts_index import CATEGORY_NAME_TO_IDS

        param = param.strip().lower()
        if not param:
            return None

        # Try to parse as category name first
        if param in CATEGORY_NAME_TO_IDS:
            return CATEGORY_NAME_TO_IDS[param]

        # Try to parse as comma-separated integers
        try:
            category_ids = []
            for part in param.split(","):
                part = part.strip()
                if part:
                    category_ids.append(int(part))
            return category_ids if category_ids else None
        except ValueError:
            logger.debug("Invalid category parameter: %s", param)
            return None


class WildcardsHandler:
    """Handler for wildcard autocomplete search."""

    def __init__(
        self,
        *,
        service=None,
        settings=None,
        scanner_provider=None,
        activation_service=None,
    ) -> None:
        if service is None:
            from ...services.wildcard_service import get_wildcard_service

            service = get_wildcard_service()
        self._service = service
        self._settings = settings
        self._scanner_provider = scanner_provider
        self._activation_service = activation_service

    async def _get_empty_state_metadata(self) -> dict[str, Any]:
        settings = self._settings or get_settings_manager()
        management_enabled = settings.is_wildcards_enabled()
        library_configured = bool(settings.get_wildcard_path())
        metadata = {
            "management_enabled": management_enabled,
            "library_configured": library_configured,
            "library_resource_count": 0,
            "active_resource_count": 0,
        }
        if not management_enabled or not library_configured:
            return metadata

        scanner_provider = self._scanner_provider or ServiceRegistry.get_wildcard_scanner
        scanner = await scanner_provider()
        cache = await scanner.get_cached_data()
        resources = [resource for resource in cache.raw_data if not resource.get("exclude")]
        activation_service = self._activation_service
        if activation_service is None:
            from ...services.wildcard_activation_service import get_wildcard_activation_service

            activation_service = get_wildcard_activation_service()
        metadata["library_resource_count"] = len(resources)
        metadata["active_resource_count"] = activation_service.count_active_resources(resources)
        return metadata

    async def search_wildcards(self, request: web.Request) -> web.Response:
        """Search managed wildcard keys for autocomplete."""

        try:
            search_term = request.query.get("search", "")
            limit = min(int(request.query.get("limit", "20")), 100)
            offset = max(0, int(request.query.get("offset", "0")))
            metadata = self._service.get_metadata(create_dir=True)
            result_entries = self._service.search_entries(
                search_term, limit=limit, offset=offset
            )
            results = [entry.key for entry in result_entries]
            entries = [
                {"key": entry.key, "values_count": entry.values_count}
                for entry in result_entries
            ]
            response_metadata = {
                "has_wildcards": metadata.has_wildcards,
                "wildcards_dir": metadata.wildcards_dir,
                "supported_formats": list(metadata.supported_formats),
            }
            if not metadata.has_wildcards:
                response_metadata.update(await self._get_empty_state_metadata())
            return web.json_response(
                {
                    "success": True,
                    "words": results,
                    "entries": entries,
                    "meta": response_metadata,
                }
            )
        except Exception as exc:
            logger.error("Error searching wildcards: %s", exc, exc_info=True)
            return web.json_response({"error": str(exc)}, status=500)


class NodeRegistryHandler:
    _IMAGE_SEND_MAX_BYTES = 64 * 1024 * 1024
    _IMAGE_SEND_TIMEOUT_SECONDS = 30.0
    # Example-image URLs come from the model metadata, and the gallery can show
    # entries from any host LM imports (CivitAI, Hugging Face, ModelScope, ...).
    # The client supplies the URL, so only obviously internal destinations are
    # refused; everything else is downloaded and validated as an image.
    _IMAGE_SEND_BLOCKED_HOST_SUFFIXES = (
        "localhost",
        "localdomain",
        "local",
        "internal",
        "home.arpa",
    )
    _IMAGE_FORMAT_EXTENSIONS = {
        "JPEG": ".jpg",
        "MPO": ".jpg",
        "PNG": ".png",
        "WEBP": ".webp",
        "GIF": ".gif",
        "BMP": ".bmp",
        "TIFF": ".tif",
    }
    _IMAGE_WIDGET_EXTENSIONS = frozenset(
        {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff"}
    )

    def __init__(
        self,
        node_registry: NodeRegistry,
        prompt_server: type[PromptServerProtocol],
        *,
        standalone_mode: bool,
    ) -> None:
        self._node_registry = node_registry
        self._prompt_server = prompt_server
        self._standalone_mode = standalone_mode
        self._refresh_lock = asyncio.Lock()
        self._last_slow_path_ts: float = 0.0

    async def register_nodes(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            nodes = data.get("nodes", [])
            client_id = data.get("client_id")
            if not isinstance(nodes, list):
                return web.json_response(
                    {"success": False, "error": "nodes must be a list"}, status=400
                )

            if not isinstance(client_id, str) or not client_id:
                return web.json_response(
                    {
                        "success": False,
                        "error": "Missing client_id parameter",
                    },
                    status=400,
                )

            for index, node in enumerate(nodes):
                if not isinstance(node, dict):
                    return web.json_response(
                        {"success": False, "error": f"Node {index} must be an object"},
                        status=400,
                    )
                node_id = node.get("node_id")
                if node_id is None:
                    return web.json_response(
                        {
                            "success": False,
                            "error": f"Node {index} missing node_id parameter",
                        },
                        status=400,
                    )
                graph_id = node.get("graph_id")
                if graph_id is None:
                    return web.json_response(
                        {
                            "success": False,
                            "error": f"Node {index} missing graph_id parameter",
                        },
                        status=400,
                    )
                graph_name = node.get("graph_name")
                try:
                    # Handle compound node IDs from expanded group subgraphs,
                    # e.g. "252:0" → 0 (parent scope is already in graph_id)
                    if isinstance(node_id, str) and ":" in node_id:
                        node["node_id"] = int(node_id.rsplit(":", 1)[-1])
                    else:
                        node["node_id"] = int(node_id)
                except (TypeError, ValueError):
                    return web.json_response(
                        {
                            "success": False,
                            "error": f"Node {index} node_id must be an integer",
                        },
                        status=400,
                    )
                node["graph_id"] = str(graph_id)
                if graph_name is None:
                    node["graph_name"] = None
                elif isinstance(graph_name, str):
                    node["graph_name"] = graph_name
                else:
                    node["graph_name"] = str(graph_name)

            await self._node_registry.register_nodes(client_id, nodes)
            return web.json_response(
                {
                    "success": True,
                    "message": f"{len(nodes)} nodes registered successfully",
                }
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to register nodes: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_registry(self, request: web.Request) -> web.Response:
        try:
            if self._standalone_mode:
                logger.warning("Registry refresh not available in standalone mode")
                return web.json_response(
                    {
                        "success": False,
                        "error": "Standalone Mode Active",
                        "message": "Cannot interact with ComfyUI in standalone mode.",
                    },
                    status=503,
                )

            current_sids = set(self._prompt_server.instance.sockets.keys())

            # Fast path: if the frontend has already pushed node data (via
            # afterConfigureGraph / graphChanged hooks), return it immediately
            # without triggering a WebSocket round-trip.
            registry_info = await self._node_registry.get_merged_registry(
                active_sids=current_sids
            )
            if registry_info["tab_count"] > 0:
                logger.debug(
                    "[LM:Registry] fast path: %s nodes across %s tabs %s",
                    registry_info["node_count"],
                    registry_info["tab_count"],
                    dict(registry_info.get("tabs", {})),
                )
                return web.json_response({"success": True, "data": registry_info})

            # Slow path: registry is empty — trigger refresh via WebSocket.
            # Serialize with an async lock so concurrent callers don't all
            # trigger separate WS refresh cycles.  The second caller will
            # re-check the fast path and (usually) find populated data.
            async with self._refresh_lock:
                # Re-check after acquiring the lock — another concurrent call
                # may have populated the cache while we were waiting.
                registry_info = await self._node_registry.get_merged_registry(
                    active_sids=current_sids
                )
                if registry_info["tab_count"] > 0:
                    logger.debug(
                        "[LM:Registry] fast path after lock wait: %s nodes across %s tabs",
                        registry_info["node_count"],
                        registry_info["tab_count"],
                    )
                    return web.json_response({"success": True, "data": registry_info})

                # Cooldown: if the slow path ran recently (< 2 s) and
                # returned empty, skip another WS round-trip.
                elapsed = time.monotonic() - self._last_slow_path_ts
                if elapsed < 2.0:
                    logger.debug(
                        "[LM:Registry] slow path cooldown (%.1fs since last refresh), returning empty",
                        elapsed,
                    )
                    return web.json_response(
                        {
                            "success": False,
                            "error": "Empty Registry",
                            "message": "No workflow nodes found — ensure ComfyUI is open and the extension is loaded.",
                        },
                        status=408,
                    )

                logger.debug(
                    "[LM:Registry] slow path: cache empty, triggering WS refresh (%s connected tabs: %s)",
                    len(current_sids), list(current_sids)[:5],
                )
                active_sids = list(current_sids)
                self._node_registry.prepare_for_refresh(active_sids)

                try:
                    self._prompt_server.instance.send_sync("lora_registry_refresh", {})
                    logger.debug(
                        "Sent registry refresh request (expecting %s clients)", len(active_sids)
                    )
                except Exception as exc:
                    logger.error("Failed to send registry refresh message: %s", exc)
                    return web.json_response(
                        {
                            "success": False,
                            "error": "Communication Error",
                            "message": f"Failed to communicate with ComfyUI frontend: {exc}",
                        },
                        status=500,
                    )

                if not await self._node_registry.wait_for_all(timeout=0.5):
                    logger.warning(
                        "Registry refresh timeout after 0.5s (%s/%s clients responded)",
                        len(active_sids) - self._node_registry.pending_client_count,
                        len(active_sids),
                    )

                # Re-read current sockets after the wait: a tab may have connected
                # while we were waiting, and we don't want to garbage-collect it.
                current_sids = set(self._prompt_server.instance.sockets.keys())
                registry_info = await self._node_registry.get_merged_registry(
                    active_sids=current_sids
                )
                self._last_slow_path_ts = time.monotonic()

            if registry_info["node_count"] == 0:
                logger.debug(
                    "[LM:Registry] refresh OK — %s connected tab(s) but 0 compatible nodes found",
                    registry_info["tab_count"],
                )
                return web.json_response(
                    {
                        "success": False,
                        "error": "Empty Registry",
                        "message": "No workflow nodes found — ensure ComfyUI is open and the extension is loaded.",
                    },
                    status=408,
                )

            return web.json_response({"success": True, "data": registry_info})
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to get registry: %s", exc, exc_info=True)
            return web.json_response(
                {"success": False, "error": "Internal Error", "message": str(exc)},
                status=500,
            )

    async def update_node_widget(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            widget_name = data.get("widget_name")
            action = data.get("action")
            value = data.get("value")
            mode = data.get("mode", "replace")
            node_ids = data.get("node_ids")

            if not action and (not isinstance(widget_name, str) or not widget_name):
                return web.json_response(
                    {
                        "success": False,
                        "error": "Missing parameter: provide either 'action' or 'widget_name'",
                    },
                    status=400,
                )

            if value is None or (isinstance(value, str) and not value):
                return web.json_response(
                    {"success": False, "error": "Missing value parameter"}, status=400
                )

            if not isinstance(node_ids, list) or not node_ids:
                return web.json_response(
                    {"success": False, "error": "node_ids must be a non-empty list"},
                    status=400,
                )

            results = []
            for entry in node_ids:
                node_identifier = entry
                graph_identifier = None
                if isinstance(entry, dict):
                    node_identifier = entry.get("node_id")
                    graph_identifier = entry.get("graph_id")

                if node_identifier is None:
                    results.append(
                        {
                            "node_id": node_identifier,
                            "graph_id": graph_identifier,
                            "success": False,
                            "error": "Missing node_id parameter",
                        }
                    )
                    continue

                try:
                    parsed_node_id = int(node_identifier)
                except (TypeError, ValueError):
                    parsed_node_id = node_identifier

                payload: dict[str, Any] = {
                    "id": parsed_node_id,
                    "value": value,
                    "mode": mode,
                }
                if action:
                    payload["action"] = action
                if widget_name:
                    payload["widget_name"] = widget_name

                if graph_identifier is not None:
                    payload["graph_id"] = str(graph_identifier)

                try:
                    self._prompt_server.instance.send_sync("lm_widget_update", payload)
                    results.append(
                        {
                            "node_id": parsed_node_id,
                            "graph_id": payload.get("graph_id"),
                            "success": True,
                        }
                    )
                except Exception as exc:  # pragma: no cover - defensive logging
                    logger.error(
                        "Error sending widget update to node %s (graph %s): %s",
                        parsed_node_id,
                        graph_identifier,
                        exc,
                    )
                    results.append(
                        {
                            "node_id": parsed_node_id,
                            "graph_id": payload.get("graph_id"),
                            "success": False,
                            "error": str(exc),
                        }
                    )

            return web.json_response({"success": True, "results": results})
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to update node widget: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_update_node_widget(self, request: web.Request) -> web.Response:
        """GET version of update_node_widget — reads parameters from query string.

        Query params:
          widget_name  (optional)   — the widget name to update (required unless action is set)
          action       (optional)   — alternative action, e.g. "inject_text" (required unless widget_name is set)
          value        (required)   — the value to set
          mode         (optional)   — "replace" (default) or "append"
          node_id      (repeatable) — target node id(s), e.g. node_id=3&node_id=5
          node_ids     (optional)   — JSON-encoded array for complex references:
                                       [{"node_id":3,"graph_id":"g1"}, ...]
        """
        try:
            widget_name = request.query.get("widget_name")
            action = request.query.get("action")
            value = request.query.get("value")
            mode = request.query.get("mode", "replace")
            node_ids_raw = request.query.get("node_ids")
            node_id_list = request.query.getall("node_id", [])

            if not action and (not isinstance(widget_name, str) or not widget_name):
                return web.json_response(
                    {
                        "success": False,
                        "error": "Missing parameter: provide either 'action' or 'widget_name'",
                    },
                    status=400,
                )

            if value is None or (isinstance(value, str) and not value):
                return web.json_response(
                    {"success": False, "error": "Missing value parameter"}, status=400
                )

            node_ids = None
            if node_ids_raw:
                try:
                    node_ids = json.loads(node_ids_raw)
                except (json.JSONDecodeError, TypeError):
                    return web.json_response(
                        {"success": False, "error": "node_ids must be a valid JSON array"},
                        status=400,
                    )
                if not isinstance(node_ids, list) or not node_ids:
                    return web.json_response(
                        {"success": False, "error": "node_ids must be a non-empty JSON array"},
                        status=400,
                    )
            elif node_id_list:
                node_ids = node_id_list

            if not isinstance(node_ids, list) or not node_ids:
                return web.json_response(
                    {"success": False, "error": "node_ids must be a non-empty list"},
                    status=400,
                )

            results = []
            for entry in node_ids:
                node_identifier = entry
                graph_identifier = None
                if isinstance(entry, dict):
                    node_identifier = entry.get("node_id")
                    graph_identifier = entry.get("graph_id")

                if node_identifier is None:
                    results.append(
                        {
                            "node_id": node_identifier,
                            "graph_id": graph_identifier,
                            "success": False,
                            "error": "Missing node_id parameter",
                        }
                    )
                    continue

                try:
                    parsed_node_id = int(node_identifier)
                except (TypeError, ValueError):
                    parsed_node_id = node_identifier

                payload: dict[str, Any] = {
                    "id": parsed_node_id,
                    "value": value,
                    "mode": mode,
                }
                if action:
                    payload["action"] = action
                if widget_name:
                    payload["widget_name"] = widget_name

                if graph_identifier is not None:
                    payload["graph_id"] = str(graph_identifier)

                try:
                    self._prompt_server.instance.send_sync("lm_widget_update", payload)
                    results.append(
                        {
                            "node_id": parsed_node_id,
                            "graph_id": payload.get("graph_id"),
                            "success": True,
                        }
                    )
                except Exception as exc:  # pragma: no cover - defensive logging
                    logger.error(
                        "Error sending widget update to node %s (graph %s): %s",
                        parsed_node_id,
                        graph_identifier,
                        exc,
                    )
                    results.append(
                        {
                            "node_id": parsed_node_id,
                            "graph_id": payload.get("graph_id"),
                            "success": False,
                            "error": str(exc),
                        }
                    )

            return web.json_response({"success": True, "results": results})
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Failed to update node widget (GET): %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    @staticmethod
    def _is_within_root(root: str, path: str) -> bool:
        """Return True when *path* resolves inside *root*."""
        try:
            root_normalized = os.path.normcase(os.path.realpath(root))
            path_normalized = os.path.normcase(os.path.realpath(path))
            return os.path.commonpath([root_normalized, path_normalized]) == root_normalized
        except (OSError, ValueError):
            return False

    @staticmethod
    def _input_directory() -> str:
        import folder_paths  # Imported lazily so standalone mode stays importable.

        return os.path.realpath(folder_paths.get_input_directory())

    def _resolve_allowed_local_path(self, path: str) -> str:
        """Resolve a local image path only when it is inside a trusted root."""
        candidate = os.path.abspath(os.path.expanduser(path))

        try:
            input_dir = self._input_directory()
        except Exception:
            input_dir = ""
        if input_dir and self._is_within_root(input_dir, candidate):
            return os.path.realpath(candidate)

        try:
            if config.is_preview_path_allowed(candidate):
                return os.path.realpath(candidate)
        except Exception:
            pass

        try:
            example_root = get_settings_manager().get("example_images_path")
        except Exception:
            example_root = ""
        if (
            isinstance(example_root, str)
            and example_root.strip()
            and self._is_within_root(example_root, candidate)
        ):
            return os.path.realpath(candidate)

        raise ValueError("Image path is not inside an allowed folder")

    def _resolve_example_static_path(self, relative_path: str) -> str:
        """Map ``/example_images_static/<relative>`` to its on-disk file."""
        try:
            example_root = get_settings_manager().get("example_images_path")
        except Exception:
            example_root = ""
        if not isinstance(example_root, str) or not example_root.strip():
            raise ValueError("Example images path is not configured")

        root = os.path.realpath(os.path.expanduser(example_root))
        candidate = os.path.realpath(
            os.path.join(root, relative_path.lstrip("/\\"))
        )
        if not self._is_within_root(root, candidate):
            raise ValueError("Invalid example image path")
        if not os.path.isfile(candidate):
            raise ValueError("Example image file not found")
        return candidate

    @staticmethod
    def _resolve_preview_path(preview_path: str) -> str:
        """Validate and resolve an ``/api/lm/previews?path=...`` target."""
        try:
            allowed = config.is_preview_path_allowed(preview_path)
        except Exception:
            allowed = False
        if not allowed:
            raise ValueError("Preview image path is not allowed")
        resolved = os.path.realpath(os.path.expanduser(preview_path))
        if not os.path.isfile(resolved):
            raise ValueError("Preview image file not found")
        return resolved

    def _try_resolve_local_url(self, url: str) -> Optional[str]:
        """Resolve LoRA Manager's own image URLs without an HTTP round trip."""
        parsed = urlparse(url)
        path = unquote(parsed.path or "")

        marker = "/example_images_static/"
        if marker in path:
            relative_path = path.split(marker, 1)[1]
            return self._resolve_example_static_path(relative_path)

        if "/api/lm/previews" in path:
            preview_paths = parse_qs(parsed.query).get("path") or []
            if not preview_paths:
                raise ValueError("Preview URL is missing its path parameter")
            return self._resolve_preview_path(preview_paths[0])

        return None

    @staticmethod
    def _read_local_image(path: str) -> bytes:
        if not os.path.isfile(path):
            raise ValueError("Image file not found")
        try:
            if os.path.getsize(path) > NodeRegistryHandler._IMAGE_SEND_MAX_BYTES:
                raise ValueError("Image is too large")
            with open(path, "rb") as handle:
                return handle.read()
        except OSError as exc:
            raise ValueError("Unable to read the image file") from exc

    @classmethod
    def _is_blocked_remote_host(cls, hostname: str) -> bool:
        """Return True for local, private, or otherwise non-public hosts.

        This keeps the client-supplied source URL from turning the endpoint
        into a fetcher for the host's own network. It is not a complete SSRF
        defense: host names are not resolved here, so a public name that
        resolves to a private address still passes.
        """
        host = (hostname or "").strip().strip("[]").lower().rstrip(".")
        if not host:
            return True
        if any(
            host == suffix or host.endswith("." + suffix)
            for suffix in cls._IMAGE_SEND_BLOCKED_HOST_SUFFIXES
        ):
            return True

        try:
            address = ipaddress.ip_address(host)
        except ValueError:
            return False
        if address.version == 6 and address.ipv4_mapped is not None:
            address = address.ipv4_mapped
        return not address.is_global

    async def _download_remote_image(self, url: str) -> bytes:
        hostname = urlparse(url).hostname or ""
        if not hostname:
            raise ValueError("Image URL is missing a host")
        if self._is_blocked_remote_host(hostname):
            raise ValueError(
                "Image URLs on local or private network addresses cannot be "
                "sent to the workflow"
            )

        downloader = await get_downloader()
        try:
            success, content, _headers = await asyncio.wait_for(
                downloader.download_to_memory(
                    url,
                    use_auth=False,
                    return_headers=True,
                ),
                timeout=self._IMAGE_SEND_TIMEOUT_SECONDS,
            )
        except asyncio.TimeoutError as exc:
            raise ValueError("Timed out downloading the image") from exc

        if not success or not isinstance(content, (bytes, bytearray)):
            raise ValueError(str(content) or "Failed to download the image")
        data = bytes(content)
        if len(data) > self._IMAGE_SEND_MAX_BYTES:
            raise ValueError("Image is too large")
        return data

    async def _resolve_image_source(
        self, source: Any
    ) -> tuple[bytes, str, Optional[str]]:
        """Return ``(bytes, original_name, trusted_local_path)``."""
        if isinstance(source, str):
            source = {"url": source}
        if not isinstance(source, dict):
            raise ValueError("Missing image source")

        path = source.get("path")
        if isinstance(path, str) and path.strip():
            resolved = await asyncio.to_thread(
                self._resolve_allowed_local_path, path.strip()
            )
            data = await asyncio.to_thread(self._read_local_image, resolved)
            return data, os.path.basename(resolved), resolved

        url = source.get("url")
        if not isinstance(url, str) or not url.strip():
            raise ValueError("Missing image source URL or path")
        url = url.strip()

        local_path = self._try_resolve_local_url(url)
        if local_path:
            data = await asyncio.to_thread(self._read_local_image, local_path)
            return data, os.path.basename(local_path), local_path

        parsed = urlparse(url)
        if parsed.scheme in ("http", "https"):
            data = await self._download_remote_image(url)
            name = os.path.basename(unquote(parsed.path)) or "image"
            return data, name, None

        raise ValueError("Unsupported image source")

    def _detect_image_extension(self, data: bytes) -> str:
        """Validate the bytes with Pillow and return the canonical extension."""
        from PIL import Image

        try:
            with Image.open(io.BytesIO(data)) as image:
                image_format = (image.format or "").upper()
                image.verify()
        except Exception as exc:
            raise ValueError("The selected file is not a supported image") from exc

        extension = self._IMAGE_FORMAT_EXTENSIONS.get(image_format)
        if not extension:
            raise ValueError(f"Unsupported image format: {image_format or 'unknown'}")
        return extension

    @staticmethod
    def _sanitize_image_stem(name: str) -> str:
        stem = os.path.splitext(os.path.basename(name or "image"))[0]
        stem = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._-")
        return stem[:60] or "image"

    def _save_image_to_input(
        self,
        data: bytes,
        source_name: str,
        extension: str,
        source_path: Optional[str] = None,
    ) -> str:
        """Persist an image into ComfyUI's input folder and return its widget value."""
        input_dir = self._input_directory()
        os.makedirs(input_dir, exist_ok=True)

        # A file already in the input root is directly usable, and keeping its
        # original name avoids surprising duplicates.
        if source_path:
            try:
                if os.path.dirname(os.path.realpath(source_path)) == os.path.realpath(
                    input_dir
                ):
                    source_extension = os.path.splitext(source_path)[1].lower()
                    if source_extension in self._IMAGE_WIDGET_EXTENSIONS:
                        return os.path.basename(source_path)
            except OSError:
                pass

        digest = hashlib.sha256(data).hexdigest()[:32]
        stem = self._sanitize_image_stem(source_name)
        base = f"lm_{digest}_{stem}"
        filename = f"{base}{extension}"
        destination = os.path.join(input_dir, filename)
        counter = 1
        while os.path.exists(destination):
            if os.path.isfile(destination) and os.path.getsize(destination) == len(data):
                return filename
            filename = f"{base}_{counter}{extension}"
            destination = os.path.join(input_dir, filename)
            counter += 1

        fd, temp_path = tempfile.mkstemp(
            prefix=".lm-image-", suffix=".tmp", dir=input_dir
        )
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(data)
            os.replace(temp_path, destination)
        except Exception:
            with contextlib.suppress(OSError):
                os.unlink(temp_path)
            raise

        return filename

    @staticmethod
    def _normalize_image_targets(
        node_ids: Any,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        targets: list[dict[str, Any]] = []
        errors: list[dict[str, Any]] = []
        if not isinstance(node_ids, list):
            return targets, errors

        for entry in node_ids:
            node_identifier = entry
            graph_identifier = None
            if isinstance(entry, dict):
                node_identifier = entry.get("node_id")
                graph_identifier = entry.get("graph_id")

            if node_identifier is None:
                errors.append(
                    {
                        "node_id": node_identifier,
                        "graph_id": graph_identifier,
                        "success": False,
                        "error": "Missing node_id parameter",
                    }
                )
                continue

            try:
                parsed_node_id = int(node_identifier)
            except (TypeError, ValueError):
                parsed_node_id = node_identifier

            target: dict[str, Any] = {"id": parsed_node_id}
            if graph_identifier is not None:
                target["graph_id"] = str(graph_identifier)
            targets.append(target)

        return targets, errors

    async def send_image_to_workflow(self, request: web.Request) -> web.Response:
        """Materialize an image and set it on one or more ComfyUI image nodes."""
        if self._standalone_mode:
            return web.json_response(
                {
                    "success": False,
                    "error": "Standalone Mode Active",
                    "message": "Cannot interact with ComfyUI in standalone mode.",
                },
                status=503,
            )

        try:
            data = await request.json()
        except Exception:
            return web.json_response(
                {"success": False, "error": "Invalid JSON body"}, status=400
            )

        if not isinstance(data, dict):
            return web.json_response(
                {"success": False, "error": "Request body must be an object"},
                status=400,
            )

        node_ids = data.get("node_ids")
        if not isinstance(node_ids, list) or not node_ids:
            return web.json_response(
                {"success": False, "error": "node_ids must be a non-empty list"},
                status=400,
            )

        targets, target_errors = self._normalize_image_targets(node_ids)
        if not targets:
            return web.json_response(
                {
                    "success": False,
                    "error": "No valid target nodes",
                    "results": target_errors,
                },
                status=400,
            )

        try:
            image_bytes, source_name, source_path = await self._resolve_image_source(
                data.get("source")
            )
            extension = await asyncio.to_thread(
                self._detect_image_extension, image_bytes
            )
            value = await asyncio.to_thread(
                self._save_image_to_input,
                image_bytes,
                source_name,
                extension,
                source_path,
            )

            results = list(target_errors)
            for target in targets:
                payload: dict[str, Any] = {
                    "id": target["id"],
                    "action": "set_image",
                    "value": value,
                }
                if "graph_id" in target:
                    payload["graph_id"] = target["graph_id"]

                try:
                    self._prompt_server.instance.send_sync(
                        "lm_widget_update", payload
                    )
                    results.append(
                        {
                            "node_id": target["id"],
                            "graph_id": target.get("graph_id"),
                            "success": True,
                        }
                    )
                except Exception as exc:  # pragma: no cover - defensive logging
                    logger.error(
                        "Error sending image to node %s (graph %s): %s",
                        target["id"],
                        target.get("graph_id"),
                        exc,
                    )
                    results.append(
                        {
                            "node_id": target["id"],
                            "graph_id": target.get("graph_id"),
                            "success": False,
                            "error": str(exc),
                        }
                    )

            return web.json_response(
                {
                    "success": True,
                    "value": value,
                    "name": source_name,
                    "results": results,
                }
            )
        except ValueError as exc:
            return web.json_response(
                {"success": False, "error": str(exc)}, status=400
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error(
                "Failed to send image to workflow: %s", exc, exc_info=True
            )
            return web.json_response(
                {"success": False, "error": str(exc)}, status=500
            )


class SidecarMigrationHandler:
    """Migrate sidecar metadata and previews between storage layouts."""

    _VALID_DIRECTIONS = ("to_centralized", "to_alongside", "relocate_root")

    def __init__(
        self,
        *,
        use_case_factory: Callable[[], SidecarMigrationUseCase] = SidecarMigrationUseCase,
        progress_callback_factory: Callable[[], Any] = WebSocketBroadcastCallback,
    ) -> None:
        self._use_case_factory = use_case_factory
        self._progress_callback_factory = progress_callback_factory

    async def migrate_sidecars(self, request: web.Request) -> web.Response:
        """Run a sidecar migration; accepts POST JSON or GET query params."""
        try:
            if request.method == "GET":
                params: Mapping[str, Any] = request.query
            else:
                try:
                    params = await request.json()
                except Exception:  # empty/invalid body: fall back to query
                    params = request.query

            direction = str(params.get("direction") or "").strip()
            if direction not in self._VALID_DIRECTIONS:
                return web.json_response(
                    {
                        "success": False,
                        "error": "direction must be 'to_centralized', 'to_alongside' or 'relocate_root'",
                    },
                    status=400,
                )

            force = params.get("force") in (True, 1, "true", "1")
            old_root = str(params.get("old_root") or "").strip()
            if direction == "relocate_root" and not old_root:
                return web.json_response(
                    {"success": False, "error": "old_root is required for relocate_root"},
                    status=400,
                )

            use_case = self._use_case_factory()
            progress_cb = self._progress_callback_factory()
            result = await use_case.execute_with_error_handling(
                direction=direction,
                progress_cb=progress_cb,
                force=force,
                old_root=old_root,
            )
            status = 200 if result.get("success") else 400
            return web.json_response(result, status=status)
        except Exception as exc:
            logger.error("Sidecar migration failed: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class TriggerGlossHandler:
    """Resolve read-only descriptions for trigger-word widgets."""

    def __init__(self, service: TriggerGlossService | None = None) -> None:
        self._service = service or TriggerGlossService()

    async def resolve_trigger_gloss(self, request: web.Request) -> web.Response:
        try:
            payload = await request.json()
        except (json.JSONDecodeError, TypeError, ValueError):
            return web.json_response(
                {"success": False, "error": "Invalid JSON request body"},
                status=400,
            )

        raw_items = payload.get("items") if isinstance(payload, dict) else None
        raw_target = payload.get("target_language") if isinstance(payload, dict) else None
        raw_provider = payload.get("provider", "google") if isinstance(payload, dict) else "google"
        retry = payload.get("retry") is True if isinstance(payload, dict) else False
        if not isinstance(raw_provider, str):
            return web.json_response(
                {"success": False, "error": "provider must be a string"},
                status=400,
            )
        if not isinstance(raw_items, list) or not raw_items or len(raw_items) > 100:
            return web.json_response(
                {"success": False, "error": "items must contain 1 to 100 entries"},
                status=400,
            )

        items: list[dict[str, str]] = []
        seen_keys: set[str] = set()
        total_characters = 0
        for raw_item in raw_items:
            if not isinstance(raw_item, dict):
                return web.json_response(
                    {"success": False, "error": "Each item requires a key and text"},
                    status=400,
                )
            key = raw_item.get("key")
            text = raw_item.get("text")
            if not isinstance(key, str) or not key.strip() or len(key) > 128:
                return web.json_response(
                    {"success": False, "error": "Item keys must be non-empty strings of at most 128 characters"},
                    status=400,
                )
            if not isinstance(text, str) or not text.strip() or len(text) > 500:
                return web.json_response(
                    {"success": False, "error": "Item text must be non-empty and at most 500 characters"},
                    status=400,
                )
            key = key.strip()
            if key in seen_keys:
                return web.json_response(
                    {"success": False, "error": "Item keys must be unique"},
                    status=400,
                )
            seen_keys.add(key)
            total_characters += len(text)
            items.append({"key": key, "text": text})

        if total_characters > 12000:
            return web.json_response(
                {"success": False, "error": "The total item text is limited to 12000 characters"},
                status=400,
            )

        try:
            target = normalize_target_language(raw_target if isinstance(raw_target, str) else "")
            resolved = await self._service.resolve_many(
                [item["text"] for item in items],
                target,
                provider=raw_provider,
                retry=retry,
            )
        except ValueError as exc:
            return web.json_response(
                {"success": False, "error": str(exc)},
                status=400,
            )
        except Exception:
            logger.exception("Trigger gloss resolution failed")
            return web.json_response(
                {"success": False, "error": "Trigger gloss resolution failed"},
                status=502,
            )

        results = {}
        for item in items:
            result = resolved.get(
                normalize_source_text(item["text"]),
                {"status": "unavailable", "text": "", "source": "none"},
            )
            results[item["key"]] = result

        return web.json_response({
            "success": True,
            "target_language": target,
            "results": results,
        })


class MiscHandlerSet:
    """Aggregate handlers into a lookup compatible with the registrar."""

    def __init__(
        self,
        *,
        health: HealthCheckHandler,
        settings: SettingsHandler,
        usage_stats: UsageStatsHandler,
        lora_code: LoraCodeHandler,
        trained_words: TrainedWordsHandler,
        model_examples: ModelExampleFilesHandler,
        node_registry: NodeRegistryHandler,
        model_library: ModelLibraryHandler,
        metadata_archive: MetadataArchiveHandler,
        backup: BackupHandler,
        filesystem: FileSystemHandler,
        custom_words: CustomWordsHandler,
        wildcards: WildcardsHandler,
        supporters: SupportersHandler,
        doctor: DoctorHandler,
        example_workflows: ExampleWorkflowsHandler,
        base_model: BaseModelHandlerSet,
        model_source_handler: Any = None,
        agent_handler: Any = None,
        download_routing: Any = None,
        sidecar_migration: Any = None,
        trigger_gloss: Any = None,
        first_run: Any = None,
    ) -> None:
        self.health = health
        self.settings = settings
        self.usage_stats = usage_stats
        self.lora_code = lora_code
        self.trained_words = trained_words
        self.model_examples = model_examples
        self.node_registry = node_registry
        self.model_library = model_library
        self.metadata_archive = metadata_archive
        self.backup = backup
        self.filesystem = filesystem
        self.custom_words = custom_words
        self.wildcards = wildcards
        self.supporters = supporters
        self.doctor = doctor
        self.example_workflows = example_workflows
        self.base_model = base_model
        self.model_source_handler = model_source_handler
        self.agent_handler = agent_handler
        self.download_routing = download_routing
        self.sidecar_migration = sidecar_migration
        self.trigger_gloss = trigger_gloss
        self.first_run = first_run

    def to_route_mapping(
        self,
    ) -> Mapping[str, Callable[[web.Request], Awaitable[web.StreamResponse]]]:
        return {
            "health_check": self.health.health_check,
            "get_init_status": self.health.get_init_status,
            "get_metadata_fetch_candidates": self.health.get_metadata_fetch_candidates,
            "get_settings": self.settings.get_settings,
            "update_settings": self.settings.update_settings,
            "get_doctor_diagnostics": self.doctor.get_doctor_diagnostics,
            "get_environment": self.doctor.get_environment,
            "repair_doctor_cache": self.doctor.repair_doctor_cache,
            "resolve_doctor_filename_conflicts": self.doctor.resolve_filename_conflicts,
            "export_doctor_bundle": self.doctor.export_doctor_bundle,
            "get_priority_tags": self.settings.get_priority_tags,
            "get_llm_models": self.settings.get_llm_models,
            "get_provider_models": self.settings.get_provider_models,
            "resolve_trigger_gloss": self.trigger_gloss.resolve_trigger_gloss,
            "update_usage_stats": self.usage_stats.update_usage_stats,
            "get_usage_stats": self.usage_stats.get_usage_stats,
            "update_lora_code": self.lora_code.update_lora_code,
            "get_update_lora_code": self.lora_code.get_update_lora_code,
            "get_trained_words": self.trained_words.get_trained_words,
            "get_model_example_files": self.model_examples.get_model_example_files,
            "register_nodes": self.node_registry.register_nodes,
            "update_node_widget": self.node_registry.update_node_widget,
            "get_update_node_widget": self.node_registry.get_update_node_widget,
            "send_image_to_workflow": self.node_registry.send_image_to_workflow,
            "get_registry": self.node_registry.get_registry,
            "check_model_exists": self.model_library.check_model_exists,
            "check_models_exist": self.model_library.check_models_exist,
            "get_model_version_download_status": self.model_library.get_model_version_download_status,
            "set_model_version_download_status": self.model_library.set_model_version_download_status,
            "delete_model_version": self.model_library.delete_model_version,
            "get_civitai_user_models": self.model_library.get_civitai_user_models,
            "get_creators": self.model_library.get_creators,
            "download_metadata_archive": self.metadata_archive.download_metadata_archive,
            "remove_metadata_archive": self.metadata_archive.remove_metadata_archive,
            "get_metadata_archive_status": self.metadata_archive.get_metadata_archive_status,
            "get_backup_status": self.backup.get_backup_status,
            "export_backup": self.backup.export_backup,
            "import_backup": self.backup.import_backup,
            "get_model_versions_status": self.model_library.get_model_versions_status,
            "open_file_location": self.filesystem.open_file_location,
            "open_settings_location": self.filesystem.open_settings_location,
            "open_backup_location": self.filesystem.open_backup_location,
            "open_wildcards_location": self.filesystem.open_wildcards_location,
            "open_sidecar_location": self.filesystem.open_sidecar_location,
            "open_model_sidecar_location": self.filesystem.open_model_sidecar_location,
            "browse_directory": self.filesystem.browse_directory,
            "create_directory": self.filesystem.create_directory,
            "validate_path": self.filesystem.validate_path,
            "search_custom_words": self.custom_words.search_custom_words,
            "search_wildcards": self.wildcards.search_wildcards,
            "get_supporters": self.supporters.get_supporters,
            "get_example_workflows": self.example_workflows.get_example_workflows,
            "get_example_workflow": self.example_workflows.get_example_workflow,
            # Hugging Face handlers
            # External model sources (Hugging Face / ModelScope)
            "list_model_source_files": self.model_source_handler.list_model_source_files,
            "download_model_source": self.model_source_handler.download_model_source,
            "get_hf_repo_files": self.model_source_handler.list_model_source_files,
            "download_hf_model": self.model_source_handler.download_model_source,
            "set_hf_url": self.model_source_handler.set_hf_url,
            "get_model_sources": self.model_source_handler.get_model_sources,
            # Agent skill handlers
            "get_agent_skills": self.agent_handler.get_agent_skills,
            "execute_agent_skill": self.agent_handler.execute_agent_skill,
            "cancel_agent_skill": self.agent_handler.cancel_agent_skill,
            # Download routing handler
            "get_download_routing": self.download_routing.get_download_routing,
            "get_civitai_download_versions": self.download_routing.get_civitai_download_versions,
            # Sidecar migration handler
            "migrate_sidecars": self.sidecar_migration.migrate_sidecars,
            # First-run welcome page handlers
            "get_first_run_info": self.first_run.get_first_run_info,
            "start_first_scan": self.first_run.start_first_scan,
            "resume_initial_scan": self.first_run.resume_initial_scan,
            # Base model handlers
            "get_base_models": self.base_model.get_base_models,
            "refresh_base_models": self.base_model.refresh_base_models,
            "get_base_model_categories": self.base_model.get_base_model_categories,
            "get_base_model_cache_status": self.base_model.get_base_model_cache_status,
        }


def build_service_registry_adapter() -> ServiceRegistryAdapter:
    return ServiceRegistryAdapter(
        get_lora_scanner=ServiceRegistry.get_lora_scanner,
        get_checkpoint_scanner=ServiceRegistry.get_checkpoint_scanner,
        get_embedding_scanner=ServiceRegistry.get_embedding_scanner,
        get_other_scanner=ServiceRegistry.get_other_scanner,
        get_downloaded_version_history_service=ServiceRegistry.get_downloaded_version_history_service,
        get_backup_service=ServiceRegistry.get_backup_service,
    )
