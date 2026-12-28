"""VAE, text encoder, denoise, weight dtype and shift."""

import hashlib
from types import SimpleNamespace

import pytest

from py.metadata_collector import metadata_processor
from py.metadata_collector.metadata_processor import MetadataProcessor
from py.nodes.save_image import SaveImageLM

EXTRA_KEYS = {"vae", "text_encoder", "weight_dtype", "shift", "denoising_strength"}


def _graph():
    return {
        "unet": {
            "class_type": "UNETLoader",
            "inputs": {"unet_name": "m.safetensors", "weight_dtype": "fp8_e4m3fn"},
        },
        "shift": {"class_type": "ModelSamplingAuraFlow", "inputs": {"model": ["unet", 0], "shift": 3.1}},
        "clip": {
            "class_type": "DualCLIPLoader",
            "inputs": {"clip_name1": "text/a.safetensors", "clip_name2": "b.safetensors", "type": "x"},
        },
        "pos": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["clip", 0], "text": "a vase"}},
        "vae": {"class_type": "VAELoader", "inputs": {"vae_name": "sub/v.safetensors"}},
        "sampler": {
            "class_type": "KSampler",
            "inputs": {"model": ["shift", 0], "positive": ["pos", 0], "denoise": 0.6},
        },
        "decode": {"class_type": "VAEDecode", "inputs": {"samples": ["sampler", 0], "vae": ["vae", 0]}},
        "save": {"class_type": "Save Image (LoraManager)", "inputs": {"images": ["decode", 0]}},
    }


@pytest.fixture
def extract(metadata_registry, monkeypatch):
    monkeypatch.setattr(metadata_processor, "standalone_mode", False)

    def run(graph, denoise=0.6):
        metadata_registry.start_collection("prompt")
        metadata_registry.set_current_prompt(SimpleNamespace(original_prompt=graph))
        metadata_registry.record_node_execution(
            "sampler", "KSampler", {"seed": [1], "steps": [20], "denoise": [denoise]}, None
        )
        metadata_registry.record_node_execution("save", "Save Image (LoraManager)", {}, None)
        params = MetadataProcessor.extract_generation_params(
            metadata_registry.get_metadata("prompt"), "save"
        )
        return {key: value for key, value in params.items() if key in EXTRA_KEYS}

    return run


def test_settings_are_read_from_the_graph(extract):
    assert extract(_graph()) == {
        "vae": "sub/v.safetensors",
        "text_encoder": "a + b",
        "weight_dtype": "fp8_e4m3fn",
        "shift": 3.1,
        "denoising_strength": 0.6,
    }


def test_settings_the_workflow_does_not_have_are_left_out(extract):
    """All from one checkpoint, full denoise; the unused loaders must not be picked up."""
    graph = _graph()
    graph["ckpt"] = {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "c.safetensors"}}
    graph["sampler"]["inputs"]["model"] = ["ckpt", 0]
    graph["pos"]["inputs"]["clip"] = ["ckpt", 1]
    graph["decode"]["inputs"]["vae"] = ["ckpt", 2]
    # A VAE used only to encode the source image is not the one that decoded the result
    graph["encode"] = {"class_type": "VAEEncode", "inputs": {"vae": ["vae", 0]}}
    graph["sampler"]["inputs"]["latent_image"] = ["encode", 0]

    assert extract(graph, denoise=1.0) == {}


def test_default_weight_dtype_is_left_out(extract):
    graph = _graph()
    graph["unet"]["inputs"]["weight_dtype"] = "default"
    assert "weight_dtype" not in extract(graph)


def test_parameters_text(monkeypatch, tmp_path):
    vae = tmp_path / "v.safetensors"
    vae.write_bytes(b"vae")
    monkeypatch.setattr("folder_paths.get_output_directory", lambda: str(tmp_path), raising=False)
    monkeypatch.setattr(
        "folder_paths.get_full_path",
        lambda kind, name: str(vae) if name == "sub/v.safetensors" else None,
        raising=False,
    )
    text = SaveImageLM().format_metadata(
        {
            "prompt": "a vase",
            "steps": "20",
            "vae": "sub/v.safetensors",
            "text_encoder": "a + b",
            "weight_dtype": "fp8_e4m3fn",
            "shift": "3.1",
            "denoising_strength": "0.6",
        }
    )
    digest = hashlib.sha256(b"vae").hexdigest()[:10]
    assert (
        f"Denoising strength: 0.6, VAE hash: {digest}, VAE: v.safetensors, "
        "Text encoder: a + b, Weight dtype: fp8_e4m3fn, Shift: 3.1, engine: ComfyUI"
    ) in text

    built_in = SaveImageLM().format_metadata({"prompt": "a vase", "vae": "taesd"})
    assert "VAE: taesd" in built_in and "VAE hash" not in built_in
