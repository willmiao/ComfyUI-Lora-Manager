"""Each save node describes only the branch that feeds it."""

from types import SimpleNamespace

import pytest

from py.metadata_collector import metadata_processor
from py.metadata_collector.metadata_processor import MetadataProcessor


@pytest.fixture(autouse=True)
def _plugin_mode(monkeypatch):
    monkeypatch.setattr(metadata_processor, "standalone_mode", False)


def _branch(name, model=("model", 0), latent=None):
    """LoRA loader -> KSampler -> VAE decode -> save node."""
    sampler_inputs = {"model": [f"lora_{name}", 0]}
    if latent:
        sampler_inputs["latent_image"] = [latent, 0]
    return {
        f"lora_{name}": {"class_type": "LoraLoaderModelOnly", "inputs": {"model": list(model)}},
        f"sampler_{name}": {"class_type": "KSampler", "inputs": sampler_inputs},
        f"decode_{name}": {"class_type": "VAEDecode", "inputs": {"samples": [f"sampler_{name}", 0]}},
        f"save_{name}": {
            "class_type": "Save Image (LoraManager)",
            "inputs": {"images": [f"decode_{name}", 0]},
        },
    }


def _run(registry, graph, seeds, marks=()):
    """Record every loader and sampler of the graph, samplers with the given seeds."""
    registry.start_collection("prompt")
    registry.set_current_prompt(SimpleNamespace(original_prompt=graph))
    if marks:
        nodes = [{"id": i, "properties": {"lm_marker_role": role}} for i, role in marks]
        registry.set_extra_data({"extra_pnginfo": {"workflow": {"nodes": nodes}}})
    for node_id, node in graph.items():
        if node["class_type"] == "LoraLoaderModelOnly":
            inputs = {"lora_name": [f"{node_id}.safetensors"], "strength_model": [1.0]}
        elif node["class_type"] == "KSampler":
            inputs = {"seed": [seeds[node_id]], "steps": [20], "denoise": [1.0]}
        else:
            inputs = {}
        registry.record_node_execution(
            node_id, node["class_type"], inputs, None, return_types=("MODEL",)
        )
    return registry.get_metadata("prompt")


MODEL = {"model": {"class_type": "UNETLoader", "inputs": {}}}


def _params(metadata, node_id):
    params = MetadataProcessor.extract_generation_params(metadata, node_id)
    return params["seed"], params["loras"]


def test_parallel_branches_do_not_mix(metadata_registry):
    graph = {**MODEL, **_branch("a"), **_branch("b")}
    # Both samplers run before either save node, as ComfyUI may schedule them
    graph["save_a"] = graph.pop("save_a")
    metadata = _run(metadata_registry, graph, {"sampler_a": 1, "sampler_b": 2})

    assert _params(metadata, "save_a") == (1, "<lora:lora_a:1.0>")
    assert _params(metadata, "save_b") == (2, "<lora:lora_b:1.0>")


def test_all_stages_of_one_image_are_kept(metadata_registry):
    graph = {**MODEL, **_branch("base"), **_branch("refine", latent="sampler_base")}
    metadata = _run(metadata_registry, graph, {"sampler_base": 1, "sampler_refine": 2})

    assert _params(metadata, "save_refine")[1] == "<lora:lora_base:1.0> <lora:lora_refine:1.0>"
    assert _params(metadata, "save_base") == (1, "<lora:lora_base:1.0>")


def test_disconnected_loader_is_not_recorded(metadata_registry):
    graph = {**MODEL, **_branch("a")}
    graph["sampler_a"]["inputs"]["model"] = ["model", 0]
    metadata = _run(metadata_registry, graph, {"sampler_a": 1})

    assert _params(metadata, "save_a") == (1, "")


@pytest.mark.parametrize(
    "source", [{"get": {"class_type": "GetNode", "inputs": {}}}, {}], ids=["GetNode", "missing node"]
)
def test_untraceable_graph_keeps_every_lora(metadata_registry, source):
    graph = {**MODEL, **source, **_branch("a"), **_branch("b")}
    graph["sampler_a"]["inputs"]["model"] = ["get", 0]
    metadata = _run(metadata_registry, graph, {"sampler_a": 1, "sampler_b": 2})

    assert _params(metadata, "save_a")[1] == "<lora:lora_a:1.0> <lora:lora_b:1.0>"


def test_unknown_save_node_keeps_every_lora(metadata_registry):
    graph = {**MODEL, **_branch("a"), **_branch("b")}
    metadata = _run(metadata_registry, graph, {"sampler_a": 1, "sampler_b": 2})

    assert _params(metadata, None)[1] == "<lora:lora_a:1.0> <lora:lora_b:1.0>"


def test_marked_sampler_of_another_branch_still_wins(metadata_registry):
    graph = {**MODEL, **_branch("a"), **_branch("b")}
    metadata = _run(
        metadata_registry,
        graph,
        {"sampler_a": 1, "sampler_b": 2},
        marks=[("sampler_b", "meta_primary_sampler")],
    )

    assert _params(metadata, "save_a")[0] == 2


def test_scoping_does_not_change_the_collected_metadata(metadata_registry):
    graph = {**MODEL, **_branch("a"), **_branch("b")}
    metadata = _run(metadata_registry, graph, {"sampler_a": 1, "sampler_b": 2})
    _params(metadata, "save_a")

    assert set(metadata["loras"]) == {"lora_a", "lora_b"}
