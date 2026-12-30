"""Shared folder-index and cached-detail builders for model query routes.

Used by the common ``/{prefix}/folder-index`` and ``/{prefix}/details`` handlers
across all model prefixes, and re-used by ``LoraRoutes`` legacy method callers.
"""

from __future__ import annotations

import asyncio
import json
import os
from typing import Any, Callable, Dict

from aiohttp import web

from ...config import config
from ...utils.metadata_manager import MetadataManager

_TRUTHY_VALUES = {"1", "true", "yes", "on"}


def is_truthy_query(value: Any) -> bool:
    return str(value or "").strip().lower() in _TRUTHY_VALUES


def build_folder_index(models, include_items: bool = True) -> dict[str, Any]:
    root: dict[str, Any] = {"count": 0, "folders": {}}
    if include_items:
        root["items"] = []
    for model in models:
        file_name = model.get("file_name", "")
        if not file_name or model.get("exclude"):
            continue
        folder = str(model.get("folder", "")).replace("\\", "/").strip("/")
        node = root
        node["count"] += 1
        for part in filter(None, folder.split("/")):
            child = node["folders"].get(part)
            if child is None:
                child = {"count": 0, "folders": {}}
                if include_items:
                    child["items"] = []
                node["folders"][part] = child
            node = child
            node["count"] += 1
        if include_items:
            relative_path = f"{folder}/{file_name}" if folder else file_name
            node["items"].append(
                {
                    "relative_path": relative_path,
                    "model_name": model.get("model_name") or file_name,
                }
            )

    def sort_node(node: dict[str, Any]) -> None:
        if include_items:
            node["items"].sort(
                key=lambda item: (item["model_name"].lower(), item["relative_path"].lower())
            )
        node["folders"] = dict(
            sorted(node["folders"].items(), key=lambda pair: pair[0].lower())
        )
        for child in node["folders"].values():
            sort_node(child)

    sort_node(root)
    return root


def build_folder_index_json(models, include_items: bool = False) -> str:
    root = build_folder_index(models, include_items=include_items)
    return json.dumps({"success": True, "root": root}, ensure_ascii=False)


async def build_folder_index_response(
    service: Any,
    request: web.Request,
    *,
    cache_owner: Any,
    logger: Any,
) -> web.Response:
    """Build a cached folder index for any model service."""
    try:
        include_items = str(request.query.get("include_items", "")).strip().lower() not in (
            "false",
            "0",
            "no",
            "off",
        )
        if is_truthy_query(request.query.get("use_active_filters")):
            models = await service.get_active_filtered_models()
            root = await asyncio.to_thread(build_folder_index, models, include_items)
            return web.json_response({"success": True, "root": root})

        scanner = service.scanner
        cache = await scanner.get_cached_data()
        models = cache.raw_data

        if include_items:
            root = await asyncio.to_thread(build_folder_index, models, include_items)
            return web.json_response({"success": True, "root": root})

        cache_version = getattr(scanner, "cache_version", None)
        if isinstance(cache_version, int):
            key = (id(scanner), cache_version)
            cached = getattr(cache_owner, "_light_folder_index_cache", None)
            if cached and cached[0] == key:
                return web.Response(text=cached[1], content_type="application/json")
            text = await asyncio.to_thread(build_folder_index_json, models, False)
            cache_owner._light_folder_index_cache = (key, text)
            return web.Response(text=text, content_type="application/json")

        text = await asyncio.to_thread(build_folder_index_json, models, False)
        return web.Response(text=text, content_type="application/json")
    except Exception as exc:
        logger.error(f"Error building folder index: {exc}", exc_info=True)
        return web.json_response({"success": False, "error": str(exc)}, status=500)


async def _find_cached_model_by_file_path(service: Any, name: str) -> Dict[str, Any] | None:
    """Match an absolute ``file_path`` directly against the scanner cache."""
    if not name or ("/" not in name and "\\" not in name):
        return None
    scanner = getattr(service, "scanner", None)
    get_cached_data = getattr(scanner, "get_cached_data", None)
    if not callable(get_cached_data):
        return None
    try:
        cache = await get_cached_data()
        raw_data = getattr(cache, "raw_data", None) or []
        wanted_abs = os.path.normcase(os.path.abspath(name))
        for item in raw_data:
            file_path = item.get("file_path")
            if file_path and os.path.normcase(os.path.abspath(file_path)) == wanted_abs:
                return item
    except Exception:
        return None
    return None


async def build_model_details_response(
    service: Any,
    request: web.Request,
    *,
    logger: Any,
    settings_manager_factory: Callable[[], Any],
) -> web.Response:
    """Return cached library metadata + local sidecar details without remote calls."""
    try:
        name = request.query.get("name")
        if not name:
            return web.Response(text="Model file name is required", status=400)

        metadata = await _find_cached_model_by_file_path(service, name)
        if metadata is None:
            metadata = await service.get_model_info_by_name(name)
        if metadata is None:
            raw_type = str(getattr(service, "model_type", "") or "model").lower()
            label = "LoRA" if raw_type in {"lora", "loras"} else raw_type.capitalize()
            return web.json_response(
                {"success": False, "error": f"{label} not found in the local library"},
                status=404,
            )
        details = dict(metadata)
        # Merge service-formatted fields (canonical sub_type, wildcard active
        # state and decorated entries, workflow refs, quantization, ...).
        # Full civitai sidecar data is applied below so it takes precedence.
        try:
            formatted = await service.format_response(dict(details))
            if isinstance(formatted, dict):
                details.update(formatted)
        except Exception:
            logger.debug("format_response enrichment skipped for details", exc_info=True)
        try:
            annotated = await service.annotate_update_flags([details])
            if annotated:
                details = annotated[0]
        except Exception:
            details["update_available"] = False
        file_path = details.get("file_path")
        if file_path:
            full_metadata = await service.get_model_metadata(file_path)
            if full_metadata:
                details["civitai"] = full_metadata
                details["description"] = full_metadata.get(
                    "description", details.get("description", "")
                )
            model_description = await service.get_model_description(file_path)
            if model_description:
                details["modelDescription"] = model_description
        details["preview_url"] = config.get_preview_static_url(details.get("preview_url", ""))
        details["preview_source"] = None
        if file_path:
            try:
                payload = await MetadataManager.load_metadata_payload(file_path)
                if isinstance(payload, dict):
                    details["preview_source"] = payload.get("preview_source")
            except Exception:
                logger.debug(
                    "Failed to load preview_source from sidecar for %s",
                    file_path,
                    exc_info=True,
                )
        response_payload: Dict[str, Any] = {
            "success": True,
            "metadata": details,
        }
        try:
            settings = settings_manager_factory()
            response_payload["use_new_license_icons"] = settings.get(
                "use_new_license_icons", True
            )
        except Exception:
            pass
        return web.json_response(response_payload)
    except Exception as exc:
        logger.error(f"Error getting model details: {exc}", exc_info=True)
        return web.json_response({"success": False, "error": str(exc)}, status=500)
