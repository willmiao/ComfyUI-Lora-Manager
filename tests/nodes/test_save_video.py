import json
import sys
from types import ModuleType, SimpleNamespace

import pytest

from py.metadata_collector.metadata_processor import MetadataProcessor
from py.nodes.save_video import SaveVideoLM


class _Video:
    def get_dimensions(self):
        return 64, 32

    def save_to(self, target, format, metadata=None):
        target.write(b"encoded")


@pytest.fixture
def saved(monkeypatch, tmp_path):
    """Stub ComfyUI and return the list of (path, format, tags) written."""
    writes = []

    def from_file(buffer):
        assert buffer.read() == b"encoded"
        return SimpleNamespace(
            save_to=lambda path, format, metadata: writes.append((path, format, metadata))
        )

    latest = ModuleType("comfy_api.latest")
    latest.InputImpl = SimpleNamespace(VideoFromFile=from_file)
    latest.Types = SimpleNamespace(VideoContainer=str)
    monkeypatch.setitem(sys.modules, "comfy_api", ModuleType("comfy_api"))
    monkeypatch.setitem(sys.modules, "comfy_api.latest", latest)
    monkeypatch.setattr("folder_paths.get_output_directory", lambda: str(tmp_path), raising=False)
    monkeypatch.setattr(
        "folder_paths.get_save_image_path",
        lambda prefix, output_dir, width, height: (output_dir, prefix, 3, "sub", prefix),
        raising=False,
    )
    monkeypatch.setattr("py.nodes.save_video.get_metadata", lambda: {})
    monkeypatch.setattr(
        MetadataProcessor,
        "to_dict",
        lambda _metadata, _id: {"prompt": "a vase", "seed": "7", "steps": "20"},
    )
    return writes


def test_parameters_and_filename_pattern(saved, tmp_path):
    video = _Video()
    result = SaveVideoLM().save_video(video, "clip_%seed%", "webm", "1")

    path, container, tags = saved[0]
    assert path == str(tmp_path / "clip_7_00003_.webm")
    assert container == "webm"
    assert list(tags) == ["parameters"]
    assert tags["parameters"].startswith("a vase\nSteps: 20, ")
    assert result["result"] == (video,)
    assert result["ui"]["images"] == [
        {"filename": "clip_7_00003_.webm", "subfolder": "sub", "type": "output"}
    ]


def test_workflow_only(saved):
    workflow = {"nodes": []}
    SaveVideoLM().save_video(
        _Video(),
        "clip",
        "mp4",
        "1",
        embed_workflow=True,
        save_with_metadata=False,
        extra_pnginfo={"workflow": workflow},
    )
    assert saved[0][2] == {"workflow": json.dumps(workflow)}


def test_wired_metadata_overwrite_applies(saved):
    SaveVideoLM().save_video(_Video(), "%seed%", "mp4", "1", metadata={"seed": 9})
    assert "9_00003_.mp4" in saved[0][0]
    assert "Seed: 9" in saved[0][2]["parameters"]


def test_overwrite_node_wired_into_save_video_stays_scoped():
    graph = {
        "save": {
            "class_type": "Save Video (LoraManager)",
            "inputs": {"video": ["video", 0], "metadata": ["ow", 0]},
        }
    }
    metadata = {
        "overwrite": {"ow": {}, "global": {}},
        "current_prompt": SimpleNamespace(original_prompt=graph),
    }
    assert MetadataProcessor._get_wired_overwrite_node_ids(metadata) == {"ow"}
