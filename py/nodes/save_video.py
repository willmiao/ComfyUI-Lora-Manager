from __future__ import annotations

import io
import json
import os
from typing import Any

import folder_paths  # pyright: ignore[reportMissingImports]

from ..metadata_collector import get_metadata
from ..metadata_collector.metadata_processor import MetadataProcessor
from .save_image import SaveImageLM


class SaveVideoLM(SaveImageLM):
    NAME = "Save Video (LoraManager)"
    CATEGORY = "Lora Manager/utils"
    DESCRIPTION = "Save a video with embedded generation metadata in compatible format"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "video": ("VIDEO", {"tooltip": "The video to save."}),
                "filename_prefix": (
                    "STRING",
                    {
                        "default": "video/ComfyUI",
                        "tooltip": "Base filename for saved videos. Supports the same format patterns as Save Image (LoraManager), like %seed%, %width%, %height%, %model%, etc.",
                    },
                ),
                "format": (
                    ["mp4", "webm", "mkv"],
                    {
                        "tooltip": "Container to save in. A video that already fits the container is copied without re-encoding; otherwise WebM is encoded as AV1 and the others as H.264.",
                    },
                ),
            },
            "optional": {
                "embed_workflow": (
                    "BOOLEAN",
                    {
                        "default": False,
                        "tooltip": "Embeds the complete workflow data into the video metadata.",
                    },
                ),
                "save_with_metadata": (
                    "BOOLEAN",
                    {
                        "default": True,
                        "tooltip": "When enabled, embeds generation parameters into the saved video metadata.",
                    },
                ),
                "metadata": (
                    "METADATA",
                    {
                        "tooltip": "Metadata overrides from Metadata Overwrite (LoraManager). Only applies to this node.",
                    },
                ),
            },
            "hidden": {
                "id": "UNIQUE_ID",
                "extra_pnginfo": "EXTRA_PNGINFO",
            },
        }

    RETURN_TYPES = ("VIDEO",)
    RETURN_NAMES = ("video",)
    FUNCTION = "save_video"

    def save_video(
        self,
        video: Any,
        filename_prefix: str,
        format: str,
        id: str,
        embed_workflow: bool = False,
        save_with_metadata: bool = True,
        metadata: dict[str, Any] | None = None,
        extra_pnginfo: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Save the video, with the generation parameters as container tags."""
        # Only available inside ComfyUI, not in standalone mode
        from comfy_api.latest import InputImpl, Types  # pyright: ignore[reportMissingImports]

        metadata_dict = MetadataProcessor.to_dict(get_metadata(), id)
        if metadata:
            metadata_dict = MetadataProcessor.apply_overwrite_params(
                metadata_dict, metadata
            )

        width, height = video.get_dimensions()
        full_output_folder, filename, counter, subfolder, _ = (
            folder_paths.get_save_image_path(
                self.format_filename(filename_prefix, metadata_dict),
                self.output_dir,
                width,
                height,
            )
        )
        os.makedirs(full_output_folder, exist_ok=True)

        tags: dict[str, str] = {}
        if save_with_metadata:
            parameters = self.format_metadata(metadata_dict)
            if parameters:
                tags["parameters"] = parameters
        if embed_workflow and extra_pnginfo and "workflow" in extra_pnginfo:
            tags["workflow"] = json.dumps(extra_pnginfo["workflow"])

        # Encode to memory first. ComfyUI JSON-quotes every tag while it encodes
        # frames, but writes strings unchanged when it copies an encoded video.
        container = Types.VideoContainer(format)
        encoded = io.BytesIO()
        video.save_to(encoded, format=container)
        encoded.seek(0)
        file = f"{filename}_{counter:05}_.{format}"
        InputImpl.VideoFromFile(encoded).save_to(
            os.path.join(full_output_folder, file), format=container, metadata=tags
        )

        return {
            "result": (video,),
            "ui": {
                "images": [{"filename": file, "subfolder": subfolder, "type": self.type}],
                "animated": (True,),
            },
        }
