"""Model sampling preset lookup and persistence."""

from __future__ import annotations

import os
from typing import Any, Mapping, Optional

from ..utils.metadata_manager import MetadataManager
from ..utils.sampling_presets import (
    infer_recommended_preset,
    merge_preset_values,
    read_custom_preset,
    read_overrides,
    validate_custom_preset,
    validate_overrides,
)
from ..utils.utils import _format_model_name_for_comfyui


class SamplingPresetModelNotFound(LookupError):
    pass


class SamplingPresetModelAmbiguous(ValueError):
    pass


class SamplingPresetService:
    def __init__(self, scanner, metadata_sync) -> None:
        self._scanner = scanner
        self._metadata_sync = metadata_sync

    @staticmethod
    def build_response(
        file_path: str,
        metadata: Mapping[str, Any],
        *,
        name: str = "",
        sub_type: str = "",
    ) -> dict[str, Any]:
        civitai = metadata.get("civitai")
        images = civitai.get("images") if isinstance(civitai, Mapping) else []
        recommended = infer_recommended_preset(images)
        if not isinstance(civitai, Mapping) or not civitai:
            recommended["status"] = "no_metadata"
        overrides = read_overrides(metadata)
        recommended["inferred"] = dict(recommended["values"])
        recommended["overrides"] = overrides
        recommended["values"] = merge_preset_values(recommended["values"], overrides)
        return {
            "file_path": file_path,
            "name": name or os.path.basename(file_path),
            "sub_type": sub_type or metadata.get("sub_type", "checkpoint"),
            "recommended": recommended,
            "custom": read_custom_preset(metadata),
        }

    @staticmethod
    async def get_presets_for_file(
        file_path: str, *, name: str = "", sub_type: str = ""
    ) -> dict[str, Any]:
        metadata = await MetadataManager.load_metadata_payload(file_path)
        return SamplingPresetService.build_response(
            file_path, metadata, name=name, sub_type=sub_type
        )

    async def _resolve_model(
        self, *, file_path: Optional[str], name: Optional[str]
    ) -> dict[str, Any]:
        if bool(file_path) == bool(name):
            raise ValueError("Specify exactly one of file_path or name")

        cache = await self._scanner.get_cached_data()
        roots = self._scanner.get_model_roots()
        matches = []
        if file_path:
            wanted = os.path.normcase(os.path.abspath(file_path))
            for item in cache.raw_data:
                candidate = item.get("file_path", "")
                if candidate and os.path.normcase(os.path.abspath(candidate)) == wanted:
                    matches.append(item)
        else:
            wanted_name = name.replace("\\", "/").strip()
            for item in cache.raw_data:
                candidate = item.get("file_path", "")
                if not candidate:
                    continue
                formatted = _format_model_name_for_comfyui(candidate, roots)
                if formatted.replace("\\", "/") == wanted_name:
                    matches.append(item)

        matches = [
            item
            for item in matches
            if item.get("sub_type") in ("checkpoint", "diffusion_model")
        ]
        unique = {os.path.abspath(item["file_path"]): item for item in matches}
        if not unique:
            raise SamplingPresetModelNotFound("Model not found in the checkpoint library")
        if len(unique) > 1:
            raise SamplingPresetModelAmbiguous(
                "Model name is ambiguous; use its full library file path"
            )
        return next(iter(unique.values()))

    async def get_presets(
        self, *, file_path: Optional[str] = None, name: Optional[str] = None
    ) -> dict[str, Any]:
        item = await self._resolve_model(file_path=file_path, name=name)
        roots = self._scanner.get_model_roots()
        return await self.get_presets_for_file(
            item["file_path"],
            name=_format_model_name_for_comfyui(item["file_path"], roots),
            sub_type=item.get("sub_type", "checkpoint"),
        )

    async def save_custom_preset(
        self,
        preset: Any,
        *,
        file_path: Optional[str] = None,
        name: Optional[str] = None,
    ) -> dict[str, Any]:
        normalized = validate_custom_preset(preset)
        item = await self._resolve_model(file_path=file_path, name=name)
        model_path = item["file_path"]
        if not os.path.isfile(os.path.abspath(model_path)):
            raise SamplingPresetModelNotFound("Model file no longer exists")

        updated = await self._metadata_sync.save_metadata_updates(
            file_path=model_path,
            updates={"sampling_presets": {"custom": normalized}},
            metadata_loader=self._metadata_sync.load_local_metadata,
            update_cache=self._scanner.update_single_model_cache,
        )
        roots = self._scanner.get_model_roots()
        return self.build_response(
            model_path,
            updated,
            name=_format_model_name_for_comfyui(model_path, roots),
            sub_type=item.get("sub_type", "checkpoint"),
        )

    async def save_overrides(
        self,
        overrides: Any = None,
        *,
        file_path: Optional[str] = None,
        name: Optional[str] = None,
        reset: bool = False,
    ) -> dict[str, Any]:
        """Merge per-field overrides onto the inferred recommended preset.

        A ``None`` value removes that field's override; ``reset`` clears every
        override but keeps the custom preset.
        """

        if overrides is not None and not isinstance(overrides, Mapping):
            raise ValueError("overrides must be an object")
        raw: Mapping[str, Any] = overrides or {}
        normalized = {} if reset else validate_overrides(raw)
        removals = set() if reset else {key for key, value in raw.items() if value is None}

        item = await self._resolve_model(file_path=file_path, name=name)
        model_path = item["file_path"]
        if not os.path.isfile(os.path.abspath(model_path)):
            raise SamplingPresetModelNotFound("Model file no longer exists")

        current = read_overrides(await MetadataManager.load_metadata_payload(model_path))
        merged = {} if reset else dict(current)
        for key in removals:
            merged.pop(key, None)
        merged.update(normalized)

        updated = await self._metadata_sync.save_metadata_updates(
            file_path=model_path,
            updates={"sampling_presets": {"overrides": merged}},
            metadata_loader=self._metadata_sync.load_local_metadata,
            update_cache=self._scanner.update_single_model_cache,
        )
        roots = self._scanner.get_model_roots()
        return self.build_response(
            model_path,
            updated,
            name=_format_model_name_for_comfyui(model_path, roots),
            sub_type=item.get("sub_type", "checkpoint"),
        )
