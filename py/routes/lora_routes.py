import asyncio
import json
import logging
from aiohttp import web
from safetensors import safe_open
from typing import Any, Dict
from server import PromptServer  # pyright: ignore[reportMissingImports]

from .base_model_routes import BaseModelRoutes
from .model_route_registrar import ModelRouteRegistrar
from ..config import config
from ..services.lora_service import LoraService
from ..services.service_registry import ServiceRegistry
from ..services.settings_manager import get_settings_manager
from ..utils.lora_block_weight import get_lbw_schema_from_keys
from ..utils.utils import get_lora_info

logger = logging.getLogger(__name__)

_TRUTHY_VALUES = {"1", "true", "yes", "on"}


def _is_truthy(value: Any) -> bool:
    """Parse an optional boolean query-string flag."""
    return str(value or "").strip().lower() in _TRUTHY_VALUES


def _build_lora_folder_index(models, include_items: bool = True):
    root = {"count": 0, "folders": {}}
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

    def sort_node(node):
        if include_items:
            node["items"].sort(
                key=lambda item: (item["model_name"].lower(), item["relative_path"].lower())
            )
        node["folders"] = dict(sorted(node["folders"].items(), key=lambda pair: pair[0].lower()))
        for child in node["folders"].values():
            sort_node(child)

    sort_node(root)
    return root


def _build_lora_folder_index_json(models, include_items: bool = False) -> str:
    root = _build_lora_folder_index(models, include_items=include_items)
    return json.dumps({"success": True, "root": root}, ensure_ascii=False)


class LoraRoutes(BaseModelRoutes):
    """LoRA-specific route controller"""

    def __init__(self):
        """Initialize LoRA routes with LoRA service"""
        super().__init__()
        self.template_name = "loras.html"

    async def initialize_services(self):
        """Initialize services from ServiceRegistry"""
        lora_scanner = await ServiceRegistry.get_lora_scanner()
        update_service = await ServiceRegistry.get_model_update_service()
        self.service = LoraService(lora_scanner, update_service=update_service)
        self.set_model_update_service(update_service)

        # Attach service dependencies
        self.attach_service(self.service)

    def setup_routes(self, app: web.Application, prefix: str = "loras"):
        """Setup LoRA routes"""
        # Schedule service initialization on app startup
        app.on_startup.append(lambda _: self.initialize_services())

        # Setup common routes with 'loras' prefix (includes page route)
        super().setup_routes(app, prefix)

    def setup_specific_routes(self, registrar: ModelRouteRegistrar, prefix: str):
        """Setup LoRA-specific routes"""
        # LoRA-specific query routes
        registrar.add_prefixed_route(
            "GET", "/api/lm/{prefix}/letter-counts", prefix, self.get_letter_counts
        )
        registrar.add_prefixed_route(
            "GET",
            "/api/lm/{prefix}/get-trigger-words",
            prefix,
            self.get_lora_trigger_words,
        )
        registrar.add_prefixed_route(
            "GET",
            "/api/lm/{prefix}/details",
            prefix,
            self.get_lora_details,
        )
        registrar.add_prefixed_route(
            "GET",
            "/api/lm/{prefix}/block-weight-schema",
            prefix,
            self.get_lora_block_weight_schema,
        )
        registrar.add_prefixed_route(
            "GET",
            "/api/lm/{prefix}/folder-index",
            prefix,
            self.get_lora_folder_index,
        )
        registrar.add_prefixed_route(
            "GET",
            "/api/lm/{prefix}/usage-tips-by-path",
            prefix,
            self.get_lora_usage_tips_by_path,
        )

        # Randomizer routes
        registrar.add_prefixed_route(
            "POST", "/api/lm/{prefix}/random-sample", prefix, self.get_random_loras
        )

        # Cycler routes
        registrar.add_prefixed_route(
            "POST", "/api/lm/{prefix}/cycler-list", prefix, self.get_cycler_list
        )

        # ComfyUI integration
        registrar.add_prefixed_route(
            "POST", "/api/lm/{prefix}/get_trigger_words", prefix, self.get_trigger_words
        )

    def _parse_specific_params(self, request: web.Request) -> Dict[str, Any]:
        """Parse LoRA-specific parameters"""
        params = {}

        # LoRA-specific parameters
        if "first_letter" in request.query:
            params["first_letter"] = request.query.get("first_letter")

        # Handle fuzzy search parameter name variation
        if request.query.get("fuzzy") == "true":
            params["fuzzy_search"] = True

        # Handle additional filter parameters for LoRAs
        if "lora_hash" in request.query:
            if not params.get("hash_filters"):
                params["hash_filters"] = {}
            params["hash_filters"]["single_hash"] = request.query["lora_hash"].lower()
        elif "lora_hashes" in request.query:
            if not params.get("hash_filters"):
                params["hash_filters"] = {}
            params["hash_filters"]["multiple_hashes"] = [
                h.lower() for h in request.query["lora_hashes"].split(",")
            ]

        return params

    def _validate_civitai_model_type(self, model_type: str) -> bool:
        """Validate CivitAI model type for LoRA"""
        from ..utils.constants import VALID_LORA_TYPES

        return model_type.lower() in VALID_LORA_TYPES

    def _get_expected_model_types(self) -> str:
        """Get expected model types string for error messages"""
        return "LORA, LoCon, or DORA"

    # LoRA-specific route handlers
    async def get_letter_counts(self, request: web.Request) -> web.Response:
        """Get count of LoRAs for each letter of the alphabet"""
        try:
            letter_counts = await self.service.get_letter_counts()
            return web.json_response({"success": True, "letter_counts": letter_counts})
        except Exception as e:
            logger.error(f"Error getting letter counts: {e}")
            return web.json_response({"success": False, "error": str(e)}, status=500)

    async def get_lora_trigger_words(self, request: web.Request) -> web.Response:
        """Get trigger words for a specific LoRA file"""
        try:
            lora_name = request.query.get("name")
            if not lora_name:
                return web.Response(text="Lora file name is required", status=400)

            trigger_words = await self.service.get_lora_trigger_words(lora_name)
            return web.json_response({"success": True, "trigger_words": trigger_words})

        except Exception as e:
            logger.error(f"Error getting lora trigger words: {e}", exc_info=True)
            return web.json_response({"success": False, "error": str(e)}, status=500)

    async def get_lora_details(self, request: web.Request) -> web.Response:
        """Get library details from the cache and local sidecar, without remote requests."""
        try:
            lora_name = request.query.get("name")
            if not lora_name:
                return web.Response(text="Lora file name is required", status=400)

            metadata = await self.service.get_model_info_by_name(lora_name)
            if metadata is None:
                return web.json_response(
                    {"success": False, "error": "LoRA not found in the local library"},
                    status=404,
                )
            details = dict(metadata)
            try:
                annotated = await self.service.annotate_update_flags([details])
                if annotated:
                    details = annotated[0]
            except Exception:
                details["update_available"] = False
            file_path = details.get("file_path")
            if file_path:
                full_metadata = await self.service.get_model_metadata(file_path)
                if full_metadata:
                    details["civitai"] = full_metadata
                    details["description"] = full_metadata.get(
                        "description", details.get("description", "")
                    )
                model_description = await self.service.get_model_description(file_path)
                if model_description:
                    details["modelDescription"] = model_description
            details["preview_url"] = config.get_preview_static_url(
                details.get("preview_url", "")
            )
            details["preview_source"] = None
            if file_path:
                try:
                    from ..utils.metadata_manager import MetadataManager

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
            # Let the info card render the same license icon set the user
            # picked in the standalone settings without an extra request.
            try:
                settings = get_settings_manager()
                response_payload["use_new_license_icons"] = settings.get(
                    "use_new_license_icons", True
                )
            except Exception:
                pass
            return web.json_response(response_payload)
        except Exception as e:
            logger.error(f"Error getting cached lora details: {e}", exc_info=True)
            return web.json_response({"success": False, "error": str(e)}, status=500)

    async def get_lora_block_weight_schema(self, request: web.Request) -> web.Response:
        """Inspect a LoRA header to expose only the blocks present in the file."""
        try:
            lora_name = request.query.get("name")
            if not lora_name:
                return web.Response(text="Lora file name is required", status=400)
            metadata = await self.service.get_model_info_by_name(lora_name)
            file_path = metadata.get("file_path") if metadata else None
            if not file_path:
                return web.json_response(
                    {"success": False, "error": "LoRA not found in the local library"},
                    status=404,
                )
            with safe_open(file_path, framework="pt", device="cpu") as lora_file:
                schema = get_lbw_schema_from_keys(lora_file.keys())
            return web.json_response({"success": True, "schema": schema})
        except Exception as e:
            logger.error(f"Error inspecting LoRA block layout: {e}", exc_info=True)
            return web.json_response({"success": False, "error": str(e)}, status=500)

    async def get_lora_folder_index(self, request: web.Request) -> web.Response:
        """Return the complete library-relative folder tree from the local cache.

        With ``use_active_filters=true`` the tree is built from the subset
        matching the LoRA Manager page's active filters (synced server-side),
        so the Quick Pick folder view mirrors the page. With
        ``include_items=false`` the response carries only ``count`` and
        ``folders`` (no per-model ``items`` arrays) and is cached by scanner
        ``cache_version`` for large libraries.
        """
        try:
            include_items = str(request.query.get("include_items", "")).strip().lower() not in (
                "false",
                "0",
                "no",
                "off",
            )
            if _is_truthy(request.query.get("use_active_filters")):
                models = await self.service.get_active_filtered_models()
                root = await asyncio.to_thread(_build_lora_folder_index, models, include_items)
                return web.json_response({"success": True, "root": root})

            scanner = self.service.scanner
            cache = await scanner.get_cached_data()
            models = cache.raw_data

            if include_items:
                root = await asyncio.to_thread(_build_lora_folder_index, models, include_items)
                return web.json_response({"success": True, "root": root})

            cache_version = getattr(scanner, "cache_version", None)
            if isinstance(cache_version, int):
                key = (id(scanner), cache_version)
                cached = getattr(self, "_light_folder_index_cache", None)
                if cached and cached[0] == key:
                    return web.Response(text=cached[1], content_type="application/json")
                text = await asyncio.to_thread(_build_lora_folder_index_json, models, False)
                self._light_folder_index_cache = (key, text)
                return web.Response(text=text, content_type="application/json")

            text = await asyncio.to_thread(_build_lora_folder_index_json, models, False)
            return web.Response(text=text, content_type="application/json")
        except Exception as e:
            logger.error(f"Error building lora folder index: {e}", exc_info=True)
            return web.json_response({"success": False, "error": str(e)}, status=500)

    async def get_lora_usage_tips_by_path(self, request: web.Request) -> web.Response:
        """Get usage tips for a LoRA by its relative path"""
        try:
            relative_path = request.query.get("relative_path")
            if not relative_path:
                return web.Response(text="Relative path is required", status=400)

            usage_tips = await self.service.get_lora_usage_tips_by_relative_path(
                relative_path
            )
            return web.json_response({"success": True, "usage_tips": usage_tips or ""})

        except Exception as e:
            logger.error(f"Error getting lora usage tips by path: {e}", exc_info=True)
            return web.json_response({"success": False, "error": str(e)}, status=500)

    async def get_random_loras(self, request: web.Request) -> web.Response:
        """Get random LoRAs based on filters and strength ranges"""
        try:
            json_data = await request.json()

            # Parse parameters
            count = json_data.get("count", 5)
            count_min = json_data.get("count_min")
            count_max = json_data.get("count_max")
            model_strength_min = float(json_data.get("model_strength_min", 0.0))
            model_strength_max = float(json_data.get("model_strength_max", 1.0))
            use_same_clip_strength = json_data.get("use_same_clip_strength", True)
            clip_strength_min = float(json_data.get("clip_strength_min", 0.0))
            clip_strength_max = float(json_data.get("clip_strength_max", 1.0))
            locked_loras = json_data.get("locked_loras", [])
            pool_config = json_data.get("pool_config")
            use_recommended_strength = json_data.get("use_recommended_strength", False)
            recommended_strength_scale_min = float(
                json_data.get("recommended_strength_scale_min", 0.5)
            )
            recommended_strength_scale_max = float(
                json_data.get("recommended_strength_scale_max", 1.0)
            )

            # Determine target count
            if count_min is not None and count_max is not None:
                import random

                target_count = random.randint(count_min, count_max)
            else:
                target_count = count

            # Validate parameters
            if target_count < 1 or target_count > 100:
                return web.json_response(
                    {"success": False, "error": "Count must be between 1 and 100"},
                    status=400,
                )

            if model_strength_min < -10 or model_strength_max > 10:
                return web.json_response(
                    {
                        "success": False,
                        "error": "Model strength must be between -10 and 10",
                    },
                    status=400,
                )

            # Get random LoRAs from service
            result_loras = await self.service.get_random_loras(
                count=target_count,
                model_strength_min=model_strength_min,
                model_strength_max=model_strength_max,
                use_same_clip_strength=use_same_clip_strength,
                clip_strength_min=clip_strength_min,
                clip_strength_max=clip_strength_max,
                locked_loras=locked_loras,
                pool_config=pool_config,
                use_recommended_strength=use_recommended_strength,
                recommended_strength_scale_min=recommended_strength_scale_min,
                recommended_strength_scale_max=recommended_strength_scale_max,
            )

            return web.json_response(
                {"success": True, "loras": result_loras, "count": len(result_loras)}
            )

        except ValueError as e:
            logger.error(f"Invalid parameter for random LoRAs: {e}")
            return web.json_response({"success": False, "error": str(e)}, status=400)
        except Exception as e:
            logger.error(f"Error getting random LoRAs: {e}", exc_info=True)
            return web.json_response({"success": False, "error": str(e)}, status=500)

    async def get_cycler_list(self, request: web.Request) -> web.Response:
        """Get filtered and sorted LoRA list for cycler widget"""
        try:
            json_data = await request.json()

            # Parse parameters
            pool_config = json_data.get("pool_config")
            sort_by = json_data.get("sort_by", "filename")

            # Get cycler list from service
            lora_list = await self.service.get_cycler_list(
                pool_config=pool_config,
                sort_by=sort_by
            )

            return web.json_response(
                {"success": True, "loras": lora_list, "count": len(lora_list)}
            )

        except Exception as e:
            logger.error(f"Error getting cycler list: {e}", exc_info=True)
            return web.json_response({"success": False, "error": str(e)}, status=500)

    async def get_trigger_words(self, request: web.Request) -> web.Response:
        """Get trigger words for specified LoRA models"""
        try:
            json_data = await request.json()
            lora_names = json_data.get("lora_names", [])
            node_ids = json_data.get("node_ids", [])

            all_trigger_words = []
            for lora_name in lora_names:
                _, trigger_words = get_lora_info(lora_name)
                all_trigger_words.extend(trigger_words)

            trigger_words_text = ", ".join(all_trigger_words) if all_trigger_words else ""

            # Send update to all connected trigger word toggle nodes
            for entry in node_ids:
                node_identifier = entry
                graph_identifier = None
                if isinstance(entry, dict):
                    node_identifier = entry.get("node_id")
                    graph_identifier = entry.get("graph_id")

                try:
                    parsed_node_id = int(node_identifier)  # pyright: ignore[reportArgumentType]
                except (TypeError, ValueError):
                    parsed_node_id = node_identifier

                payload = {
                    "id": parsed_node_id,
                    "message": trigger_words_text,
                    "groups": all_trigger_words,
                }

                if graph_identifier is not None:
                    payload["graph_id"] = str(graph_identifier)

                PromptServer.instance.send_sync("trigger_word_update", payload)

            return web.json_response({"success": True})

        except Exception as e:
            logger.error(f"Error getting trigger words: {e}")
            return web.json_response({"success": False, "error": str(e)}, status=500)
