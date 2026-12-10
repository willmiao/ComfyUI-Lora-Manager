"""Services responsible for recipe metadata analysis."""

from __future__ import annotations

import asyncio
import base64
import json
import os
import tempfile
from dataclasses import dataclass
from typing import Any, Callable, Optional

from ...config import config
from ...utils.exif_utils import ExifUtils
from ...utils.utils import calculate_recipe_fingerprint
from ...utils.civitai_utils import (
    extract_civitai_comfy_metadata,
    extract_civitai_image_id,
    rewrite_preview_url,
)
from ...utils.video_metadata import get_video_comfy_metadata
from ...recipes.enrichment import RecipeEnricher
from .errors import (
    RecipeDownloadError,
    RecipeNotFoundError,
    RecipeServiceError,
    RecipeValidationError,
)


@dataclass(frozen=True)
class AnalysisResult:
    """Return payload from analysis operations."""

    payload: dict[str, Any]
    status: int = 200


class RecipeAnalysisService:
    """Extract recipe metadata from various image sources."""

    def __init__(
        self,
        *,
        exif_utils,
        recipe_parser_factory,
        downloader_factory: Callable[[], Any],
        metadata_collector: Optional[Callable[[], Any]] = None,
        metadata_processor_cls: Optional[type] = None,
        metadata_registry_cls: Optional[type] = None,
        standalone_mode: bool = False,
        preview_path_validator: Optional[Callable[[str], bool]] = None,
        logger,
    ) -> None:
        self._exif_utils = exif_utils
        self._recipe_parser_factory = recipe_parser_factory
        self._downloader_factory = downloader_factory
        self._metadata_collector = metadata_collector
        self._metadata_processor_cls = metadata_processor_cls
        self._metadata_registry_cls = metadata_registry_cls
        self._standalone_mode = standalone_mode
        self._preview_path_validator = preview_path_validator or config.is_preview_path_allowed
        self._logger = logger

    async def analyze_uploaded_image(
        self,
        *,
        image_bytes: bytes | None,
        recipe_scanner,
    ) -> AnalysisResult:
        """Analyze an uploaded image payload."""

        if not image_bytes:
            raise RecipeValidationError("No image data provided")

        temp_path = self._write_temp_file(image_bytes)
        try:
            is_video = get_video_comfy_metadata(temp_path) is not None
            extension = ".mp4"
            if image_bytes.startswith(b"\x1a\x45\xdf\xa3"):
                extension = ".webm"

            metadata = self._exif_utils.extract_image_metadata(temp_path)
            if not metadata:
                return AnalysisResult(
                    {
                        "error": "No metadata found in this image",
                        "loras": [],
                        "is_video": is_video,
                        "extension": extension if is_video else ".jpg",
                        "diagnostics": {
                            "channel": "upload",
                            "exif_present": False,
                        },
                    }
                )

            result = await self._parse_metadata(
                metadata,
                recipe_scanner=recipe_scanner,
                image_path=None,
                include_image_base64=False,
                is_video=is_video,
                extension=extension if is_video else ".jpg",
            )
            result.payload["diagnostics"] = {
                "channel": "upload",
                "exif_present": True,
                "exif_parser": result.payload.get("parser"),
            }
            workflow = self._read_embedded_workflow(temp_path)
            if workflow:
                result.payload["workflow"] = workflow
            return result
        finally:
            self._safe_cleanup(temp_path)

    async def analyze_remote_image(
        self,
        *,
        url: str | None,
        recipe_scanner,
        civitai_client,
    ) -> AnalysisResult:
        """Analyze an image accessible via URL, including Civitai integration."""

        if not url:
            raise RecipeValidationError("No URL provided")

        if civitai_client is None:
            raise RecipeServiceError("Civitai client unavailable")

        temp_path = None
        metadata: Optional[dict[str, Any]] = None
        image_info: Optional[dict[str, Any]] = None
        is_video = False
        extension = ".jpg"  # Default
        # Workflow recovered from embedded media or CivitAI's meta.comfy copy.
        recovered_workflow: Any = None
        comfy_prompt: Any = None
        comfy_metadata: dict[str, Any] = {}
        # Diagnostics collected during analysis; surfaced in the payload so
        # callers can persist an import_info block explaining empty LoRA lists.
        diagnostics: dict[str, Any] = {"channel": "url"}

        try:
            civitai_image_id = extract_civitai_image_id(url)
            diagnostics["civitai_image"] = bool(civitai_image_id)
            if civitai_image_id:
                image_info = await civitai_client.get_image_info(
                    civitai_image_id, source_url=url
                )
                if not image_info:
                    raise RecipeDownloadError(
                        "Failed to fetch image information from Civitai"
                    )

                image_url = image_info.get("url")
                if not image_url:
                    raise RecipeDownloadError("No image URL found in Civitai response")

                is_video = image_info.get("type") == "video"

                # Use optimized preview URLs if possible
                rewritten_url, _ = rewrite_preview_url(
                    image_url, media_type=image_info.get("type")
                )
                if rewritten_url:
                    image_url = rewritten_url

                if is_video:
                    # Extract extension from URL
                    url_path = image_url.split("?")[0].split("#")[0]
                    extension = os.path.splitext(url_path)[1].lower() or ".mp4"
                else:
                    extension = ".jpg"

                temp_path = self._create_temp_path(suffix=extension)
                await self._download_image(image_url, temp_path)

                comfy_metadata = extract_civitai_comfy_metadata(image_info)
                recovered_workflow = comfy_metadata.get("workflow")
                comfy_prompt = comfy_metadata.get("prompt")
                diagnostics["comfy_present"] = bool(comfy_metadata)

                metadata = image_info.get("meta") if "meta" in image_info else None
                if (
                    isinstance(metadata, dict)
                    and "meta" in metadata
                    and isinstance(metadata["meta"], dict)
                ):
                    metadata = metadata["meta"]

                # Diagnostics: capture the API meta shape before injecting
                # modelVersionIds / browsingLevel so the recipe modal can
                # explain why an import ended up without LoRAs.
                diagnostics["api_meta_present"] = isinstance(metadata, dict)
                if isinstance(metadata, dict):
                    diagnostics["api_meta_keys"] = sorted(metadata.keys())

                # Include modelVersionIds from root level if available.
                # CivitAI API returns modelVersionIds at root level, not in meta.
                # When meta is null (None), create a minimal dict so downstream
                # parsers can still discover LoRAs and checkpoints.
                model_version_ids = image_info.get("modelVersionIds")
                diagnostics["api_model_version_ids"] = (
                    len(model_version_ids)
                    if isinstance(model_version_ids, list)
                    else 0
                )
                if model_version_ids:
                    if isinstance(metadata, dict):
                        metadata["modelVersionIds"] = model_version_ids
                    else:
                        metadata = {"modelVersionIds": model_version_ids}

                # Inject browsingLevel (canonical integer) so the recipe's
                # preview_nsfw_level can be set, enabling proper NSFW blur
                # of the preview image.  Fall back to nsfwLevel (string)
                # when browsingLevel is absent.
                if isinstance(metadata, dict):
                    browsing_level = image_info.get("browsingLevel")
                    nsfw_level_str = image_info.get("nsfwLevel")
                    if isinstance(browsing_level, int) and browsing_level > 0:
                        metadata["browsingLevel"] = browsing_level
                    elif (
                        isinstance(nsfw_level_str, str)
                        and nsfw_level_str
                        in (
                            "PG", "PG13", "R", "X", "XXX", "Blocked",
                        )
                    ):
                        from ...utils.constants import NSFW_LEVELS

                        metadata["browsingLevel"] = NSFW_LEVELS.get(
                            nsfw_level_str, 0
                        )

                # Validate that metadata contains meaningful recipe fields
                # If not, treat as None to trigger EXIF extraction from downloaded image
                if isinstance(metadata, dict) and not self._has_recipe_fields(metadata):
                    self._logger.debug(
                        "Civitai API metadata lacks recipe fields, will extract from EXIF"
                    )
                    metadata = None
            else:
                # Basic extension detection for non-Civitai URLs
                url_path = url.split("?")[0].split("#")[0]
                extension = os.path.splitext(url_path)[1].lower()
                if extension in [".mp4", ".webm"]:
                    is_video = True
                else:
                    extension = ".jpg"

                temp_path = self._create_temp_path(suffix=extension)
                await self._download_image(url, temp_path)

            # Always extract EXIF from the downloaded image for generation
            # params (prompt, negative prompt, sampler, steps, etc.).
            # Previously this was gated on ``metadata is None``, but that
            # skipped EXIF entirely when API metadata (modelVersionIds,
            # browsingLevel) is present, losing all generation parameters.
            exif_metadata = await asyncio.to_thread(
                self._exif_utils.extract_image_metadata, temp_path
            )
            recovered_workflow = (
                await asyncio.to_thread(self._read_embedded_workflow, temp_path)
                or recovered_workflow
            )
            if not exif_metadata and comfy_prompt is not None:
                exif_metadata = json.dumps(comfy_prompt)

            # CivitAI's optimized rendition usually drops container metadata.
            # Use the original only when neither it nor meta.comfy supplied the
            # generation metadata or workflow.
            needs_original = not exif_metadata or (
                not recovered_workflow and (is_video or bool(comfy_metadata))
            )
            if needs_original and civitai_image_id and image_info:
                original_url = image_info.get("url")
                if original_url:
                    self._logger.debug(
                        "Optimized media and API metadata are incomplete, "
                        "falling back to original media: %s",
                        original_url,
                    )
                    original_url_path = original_url.split("?")[0].split("#")[0]
                    original_extension = os.path.splitext(original_url_path)[1] or extension
                    orig_temp_path = self._create_temp_path(suffix=original_extension)
                    try:
                        await self._download_image(original_url, orig_temp_path)
                        exif_metadata = await asyncio.to_thread(
                            self._exif_utils.extract_image_metadata,
                            orig_temp_path,
                        ) or exif_metadata
                        recovered_workflow = (
                            await asyncio.to_thread(
                                self._read_embedded_workflow, orig_temp_path
                            )
                            or recovered_workflow
                        )
                    finally:
                        self._safe_cleanup(orig_temp_path)

            diagnostics["exif_present"] = bool(exif_metadata)

            # Parse EXIF data (typically a string like parameters/prompt/workflow)
            # and API metadata (dict with modelVersionIds, browsingLevel) separately,
            # then merge: API loras/checkpoint override, EXIF gen_params fill in gaps.
            # This mirrors the two-pass approach in _do_import_from_url.
            exif_parsed_result = None
            if isinstance(exif_metadata, str):
                exif_parser = self._recipe_parser_factory.create_parser(exif_metadata)
                if exif_parser:
                    diagnostics["exif_parser"] = exif_parser.__class__.__name__
                    exif_data = await exif_parser.parse_metadata(
                        exif_metadata, recipe_scanner=recipe_scanner,
                    )
                    if exif_data and not exif_data.get("error"):
                        exif_parsed_result = exif_data

            # Merge API metadata (dict) with EXIF data (if dict) for the
            # CivitaiApiMetadataParser.  If EXIF data is a string it was
            # parsed above — don't try to merge a string into a dict.
            merged = {}
            if isinstance(exif_metadata, dict):
                merged.update(exif_metadata)
            if isinstance(metadata, dict):
                merged.update(metadata)

            result = await self._parse_metadata(
                merged,
                recipe_scanner=recipe_scanner,
                image_path=temp_path,
                include_image_base64=True,
                is_video=is_video,
                extension=extension,
            )

            # Merge EXIF string-parsed gen_params into the API result.
            # API gen_params take priority (they come later via update).
            if exif_parsed_result and not result.payload.get("error"):
                exif_gp = exif_parsed_result.get("gen_params") or {}
                result_gp = result.payload.get("gen_params") or {}
                merged_gp = {**exif_gp, **result_gp}
                if merged_gp:
                    result.payload["gen_params"] = merged_gp

                # The API-only parse (meta=null with only modelVersionIds)
                # yields a checkpoint but no LoRAs; the image EXIF carries the
                # full resource list. Fill the gaps the API parse left open.
                if not result.payload.get("loras"):
                    exif_loras = exif_parsed_result.get("loras") or []
                    if exif_loras:
                        result.payload["loras"] = exif_loras
                if not result.payload.get("checkpoint") and not result.payload.get("model"):
                    exif_checkpoint = exif_parsed_result.get("model") or exif_parsed_result.get(
                        "checkpoint"
                    )
                    if exif_checkpoint:
                        result.payload["checkpoint"] = exif_checkpoint
                if not result.payload.get("base_model") and exif_parsed_result.get("base_model"):
                    result.payload["base_model"] = exif_parsed_result["base_model"]

            if civitai_image_id and image_info and not result.payload.get("error"):
                # Use the metadata dict we built (may contain modelVersionIds
                # and browsingLevel from the API root level).  Do NOT pass
                # image_info.get("meta") — it is null for images whose meta
                # lives at the root level only.  Also do NOT derive
                # model_version_id from modelVersionIds[0] — that array mixes
                # checkpoints, LoRAs, and other types without ordering
                # guarantees; the parser already resolved them correctly.
                recipe_for_enrich = {
                    "gen_params": result.payload.get("gen_params", {}),
                    "loras": result.payload.get("loras", []),
                    "base_model": result.payload.get("base_model", "") or "",
                    "checkpoint": result.payload.get("checkpoint") or result.payload.get("model"),
                    "source_path": url,
                }

                await RecipeEnricher.enrich_recipe(
                    recipe=recipe_for_enrich,
                    civitai_client=civitai_client,
                    request_params=None,
                    prefetched_civitai_meta_raw=(
                        metadata if isinstance(metadata, dict) else None
                    ),
                    prefetched_model_version_id=None,
                )

                result.payload["gen_params"] = recipe_for_enrich["gen_params"]
                if recipe_for_enrich.get("checkpoint"):
                    result.payload["checkpoint"] = recipe_for_enrich["checkpoint"]
                if recipe_for_enrich.get("base_model"):
                    result.payload["base_model"] = recipe_for_enrich["base_model"]

                # Extract browsingLevel from our constructed metadata for NSFW blur
                if isinstance(metadata, dict):
                    bl = metadata.get("browsingLevel")
                    if isinstance(bl, int) and bl > 0:
                        result.payload["preview_nsfw_level"] = bl

            diagnostics["is_video"] = is_video
            result.payload["diagnostics"] = diagnostics
            if recovered_workflow:
                result.payload["workflow"] = recovered_workflow
            return result
        finally:
            if temp_path:
                self._safe_cleanup(temp_path)

    async def analyze_local_image(
        self,
        *,
        file_path: str | None,
        recipe_scanner,
        ignore_recipe_metadata: bool = False,
    ) -> AnalysisResult:
        """Analyze a file already present on disk."""

        if not file_path:
            raise RecipeValidationError("No file path provided")

        normalized_path = os.path.normpath(file_path.strip('"').strip("'"))
        if not self._preview_path_validator(normalized_path):
            raise RecipeValidationError("Local image path is outside allowed directories")
        if not os.path.isfile(normalized_path):
            raise RecipeNotFoundError("File not found")

        is_video = get_video_comfy_metadata(normalized_path) is not None
        extension = os.path.splitext(normalized_path)[1].lower() or ".jpg"

        metadata = await asyncio.to_thread(
            self._exif_utils.extract_image_metadata, normalized_path
        )
        if not metadata:
            result = self._metadata_not_found_response(normalized_path)
            result.payload["diagnostics"] = {
                "channel": "local",
                "exif_present": False,
            }
            result.payload["is_video"] = is_video
            result.payload["extension"] = extension
            return result

        if ignore_recipe_metadata:
            # Re-import: re-parse the original embedded generation metadata
            # instead of the recipe JSON block LoRA Manager appended on save.
            from ...recipes.parsers.recipe_format import strip_recipe_metadata

            metadata = strip_recipe_metadata(metadata)
            if not metadata:
                result = self._metadata_not_found_response(normalized_path)
                result.payload["diagnostics"] = {
                    "channel": "local",
                    "exif_present": True,
                    "ignore_recipe_metadata": True,
                    "reason": "only_recipe_metadata",
                }
                return result

        result = await self._parse_metadata(
            metadata,
            recipe_scanner=recipe_scanner,
            image_path=normalized_path,
            include_image_base64=True,
            is_video=is_video,
            extension=extension,
        )
        result.payload["diagnostics"] = {
            "channel": "local",
            "exif_present": True,
            "exif_parser": result.payload.get("parser"),
        }
        workflow = self._read_embedded_workflow(normalized_path)
        if workflow:
            result.payload["workflow"] = workflow
        return result

    async def analyze_widget_metadata(self, *, recipe_scanner) -> AnalysisResult:
        """Analyse the most recent generation metadata for widget saves."""

        if self._metadata_collector is None or self._metadata_processor_cls is None:
            raise RecipeValidationError("Metadata collection not available")

        raw_metadata = self._metadata_collector()
        metadata_dict = self._metadata_processor_cls.to_dict(raw_metadata)
        if not metadata_dict:
            raise RecipeValidationError("No generation metadata found")

        latest_image = None
        if not self._standalone_mode and self._metadata_registry_cls is not None:
            metadata_registry = self._metadata_registry_cls()
            latest_image = metadata_registry.get_first_decoded_image()

        if latest_image is None:
            raise RecipeValidationError(
                "No recent images found to use for recipe. Try generating an image first."
            )

        image_bytes = self._convert_tensor_to_png_bytes(latest_image)
        if image_bytes is None:
            raise RecipeValidationError(
                "Cannot handle this data shape from metadata registry"
            )

        return AnalysisResult(
            {
                "metadata": metadata_dict,
                "image_bytes": image_bytes,
            }
        )

    # Internal helpers -------------------------------------------------

    def _has_recipe_fields(self, metadata: dict[str, Any]) -> bool:
        """Check if metadata contains meaningful recipe-related fields."""
        recipe_fields = {
            "prompt",
            "negative_prompt",
            "resources",
            "additionalResources",
            "comfy",
            "hashes",
            "params",
            "generationData",
            "Workflow",
            "prompt_type",
            "positive",
            "negative",
            # modelVersionIds is injected at the root level by CivitAI's image
            # API when meta is null. It carries the version IDs of ALL models
            # (checkpoint + LoRAs) used to generate the image.
            "modelVersionIds",
        }
        return any(field in metadata for field in recipe_fields)

    async def _parse_metadata(
        self,
        metadata: dict[str, Any],
        *,
        recipe_scanner,
        image_path: Optional[str],
        include_image_base64: bool,
        is_video: bool = False,
        extension: str = ".jpg",
    ) -> AnalysisResult:
        parser = self._recipe_parser_factory.create_parser(metadata)
        if parser is None:
            # Provide more specific error message based on metadata source
            if not metadata:
                error_msg = "This image does not contain any generation metadata (prompt, models, or parameters)"
            else:
                error_msg = "No parser found for this image"
            payload: dict[str, Any] = {"error": error_msg, "loras": []}
            if include_image_base64 and image_path:
                image_base64 = self._encode_media_file(image_path)
                if image_base64 is not None:
                    payload["image_base64"] = image_base64
            payload["is_video"] = is_video
            payload["extension"] = extension
            return AnalysisResult(payload)

        # Only the Civitai image parser accepts a local_cache parameter;
        # passing it to other parsers would raise TypeError. Lazy import
        # mirrors the repo style used in recipe_handlers.
        from ...recipes.parsers.civitai_image import CivitaiApiMetadataParser

        if isinstance(parser, CivitaiApiMetadataParser):
            local_cache = await recipe_scanner.build_local_hash_cache()
            result = await parser.parse_metadata(
                metadata, recipe_scanner=recipe_scanner, local_cache=local_cache
            )
        else:
            result = await parser.parse_metadata(
                metadata, recipe_scanner=recipe_scanner
            )

        # Record which parser handled the metadata so import diagnostics
        # can distinguish e.g. ComfyUI workflow sources.
        result["parser"] = parser.__class__.__name__

        if include_image_base64 and image_path:
            image_base64 = self._encode_media_file(image_path)
            if image_base64 is not None:
                result["image_base64"] = image_base64

        result["is_video"] = is_video
        result["extension"] = extension

        if "error" in result and not result.get("loras"):
            return AnalysisResult(result)

        fingerprint = calculate_recipe_fingerprint(result.get("loras", []))
        result["fingerprint"] = fingerprint

        matching_recipes: list[str] = []
        if fingerprint:
            matching_recipes = await recipe_scanner.find_recipes_by_fingerprint(
                fingerprint
            )
        result["matching_recipes"] = matching_recipes

        return AnalysisResult(result)

    async def _download_image(self, url: str, temp_path: str) -> None:
        downloader = await self._downloader_factory()
        success, result = await downloader.download_public_file(url, temp_path)
        if not success:
            raise RecipeDownloadError(f"Failed to download image from URL: {result}")

    def _read_embedded_workflow(self, image_path: Optional[str]) -> Optional[str]:
        """Return a ComfyUI workflow embedded in ``image_path``, if any.

        The raw metadata string extractor stops at the generation parameters
        (``prompt``/``parameters``), so the UI-format workflow has to be read
        through the structured metadata reader. Failures map to ``None``.
        """
        if not image_path or not os.path.exists(image_path):
            return None
        try:
            metadata = self._exif_utils._load_structured_metadata(image_path)
        except Exception as exc:
            self._logger.debug(
                "Failed to read embedded workflow from %s: %s", image_path, exc
            )
            return None
        workflow = metadata.get("workflow") if isinstance(metadata, dict) else None
        return workflow if isinstance(workflow, str) and workflow else None

    def _metadata_not_found_response(self, path: str) -> AnalysisResult:
        payload: dict[str, Any] = {
            "error": "No metadata found in this image",
            "loras": [],
        }
        if os.path.exists(path):
            image_base64 = self._encode_media_file(path)
            if image_base64 is not None:
                payload["image_base64"] = image_base64
        return AnalysisResult(payload)

    def _write_temp_file(self, data: bytes) -> str:
        with tempfile.NamedTemporaryFile(delete=False, suffix=".jpg") as temp_file:
            temp_file.write(data)
            return temp_file.name

    def _create_temp_path(self, suffix: str = ".jpg") -> str:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as temp_file:
            return temp_file.name

    def _safe_cleanup(self, path: Optional[str]) -> None:
        if path and os.path.exists(path):
            try:
                os.unlink(path)
            except Exception as exc:  # pragma: no cover - defensive logging
                self._logger.error("Error deleting temporary file: %s", exc)

    def _encode_media_file(self, path: str) -> Optional[str]:
        if not self._is_supported_media_file(path):
            return None
        return self._encode_file(path)

    @staticmethod
    def _is_supported_media_file(path: str) -> bool:
        try:
            with open(path, "rb") as media_file:
                header = media_file.read(64)
        except OSError:
            return False

        if header.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF87a", b"GIF89a", b"\xff\x0a")):
            return True
        if len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP":
            return True
        if len(header) >= 12 and header[4:8] == b"ftyp":
            return True
        if header.startswith(b"\x1a\x45\xdf\xa3"):
            return True
        return ExifUtils._is_jxl_container(header) or ExifUtils._is_avif_container(header)

    def _encode_file(self, path: str) -> str:
        with open(path, "rb") as image_file:
            return base64.b64encode(image_file.read()).decode("utf-8")

    def _convert_tensor_to_png_bytes(self, latest_image: Any) -> Optional[bytes]:
        from ...utils.image_tensor import tensor_to_png_bytes

        return tensor_to_png_bytes(latest_image)
