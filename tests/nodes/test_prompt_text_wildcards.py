from __future__ import annotations

import json
import sys
import types
from types import SimpleNamespace
from typing import Any, cast

from py.nodes.prompt import PromptLM
from py.nodes.text import TextLM


def test_text_lm_expands_wildcards_before_output(monkeypatch):
    node = TextLM()

    expand_calls = []

    class StubService:
        def expand_text(self, text, seed=None):
            expand_calls.append((text, seed))
            return "expanded text"

    monkeypatch.setattr("py.nodes.text.get_wildcard_service", lambda: StubService())

    assert node.process("__flower__", seed=9) == ("expanded text",)
    assert expand_calls == [("__flower__", 9)]


def test_prompt_lm_expands_before_appending_trigger_words(monkeypatch):
    node = PromptLM()

    class StubService:
        def expand_text(self, text, seed=None):
            assert text == "__flower__"
            assert seed == 42
            return "rose"

    class StubEncoder:
        def encode(self, clip, prompt):
            assert clip == "clip"
            assert prompt == "artist style, rose"
            return ("conditioning",)

    monkeypatch.setattr("py.nodes.prompt.get_wildcard_service", lambda: StubService())
    monkeypatch.setattr("nodes.CLIPTextEncode", lambda: StubEncoder(), raising=False)

    result = node.encode("__flower__", "clip", seed=42, trigger_words1="artist style")

    assert result == ("conditioning", "artist style, rose")


def test_prompt_lm_input_types_expose_input_only_seed():
    input_types = PromptLM.INPUT_TYPES()
    seed_type, seed_options = input_types["optional"]["seed"]

    assert seed_type == "INT"
    assert seed_options["forceInput"] is True
    assert "wildcard generation" in cast(Any, seed_options)["tooltip"]


def test_text_lm_input_types_expose_input_only_seed():
    input_types = TextLM.INPUT_TYPES()
    seed_type, seed_options = input_types["optional"]["seed"]

    assert seed_type == "INT"
    assert seed_options["forceInput"] is True
    assert "wildcard generation" in cast(Any, seed_options)["tooltip"]


def test_prompt_lm_input_types_resolve_dynamic_trigger_words_slots():
    optional = PromptLM.INPUT_TYPES()["optional"]

    assert "trigger_words1" in optional
    assert optional["trigger_words1"][0] == "STRING"

    assert "trigger_words4" in optional
    trigger_type, trigger_options = optional["trigger_words4"]
    assert trigger_type == "STRING"
    assert cast(Any, trigger_options)["forceInput"] is True

    # Dynamic slots resolve on demand without becoming real entries.
    assert "trigger_words4" not in dict(optional)

    # The bare name is what workflows saved before ``trigger_words1`` used.
    assert "trigger_words" in optional
    assert optional["trigger_words"][0] == "STRING"


def test_prompt_lm_input_types_serialize_only_static_slots():
    """ComfyUI's /object_info route json.dumps INPUT_TYPES() directly."""
    payload = json.loads(json.dumps(PromptLM.INPUT_TYPES()))

    assert set(payload["optional"]) == {"seed", "trigger_words1"}
    assert payload["optional"]["trigger_words1"][0] == "STRING"


def test_text_lm_is_changed_forces_rerun_without_seed_when_text_is_dynamic():
    result = TextLM.IS_CHANGED("__flower__", seed=None)

    assert result != result


def test_text_lm_is_changed_forces_rerun_for_punctuated_wildcard():
    result = TextLM.IS_CHANGED("__anime/bang_dream!__", seed=None)

    assert result != result


def test_text_lm_is_changed_keeps_cache_for_seeded_or_static_text():
    assert TextLM.IS_CHANGED("__flower__", seed=7) is False
    assert TextLM.IS_CHANGED("plain text", seed=None) is False
    assert TextLM.IS_CHANGED("{red|blue}", seed=7) is False


def test_prompt_lm_is_changed_forces_rerun_without_seed_when_text_is_dynamic():
    result = PromptLM.IS_CHANGED("{red|blue}", clip="clip", seed=None)

    assert result != result


def test_prompt_lm_is_changed_keeps_cache_for_seeded_or_static_text():
    assert PromptLM.IS_CHANGED("__flower__", clip="clip", seed=11) is False
    assert PromptLM.IS_CHANGED("plain text", clip="clip", seed=None) is False


def _linked_prompt(upstream_inputs):
    return {
        "1": {"class_type": "TextMultiline", "inputs": upstream_inputs},
        "2": {
            "class_type": "PromptLM",
            "inputs": {"text": ["1", 0], "clip": ["3", 0]},
        },
    }


def _chained_prompt(text):
    return {
        "1": {"class_type": "TextMultiline", "inputs": {"text": text}},
        "2": {"class_type": "StringTrim", "inputs": {"text": ["1", 0]}},
        "3": {
            "class_type": "PromptLM",
            "inputs": {"text": ["2", 0], "clip": ["4", 0]},
        },
    }


def test_prompt_lm_is_changed_forces_rerun_for_linked_dynamic_text():
    prompt = _linked_prompt({"text": "{red|blue|green}"})

    result = PromptLM.IS_CHANGED(None, clip="clip", seed=None, prompt=prompt, unique_id="2")

    assert result != result


def test_prompt_lm_is_changed_keeps_cache_for_linked_static_text():
    prompt = _linked_prompt({"text": "a plain static prompt"})

    assert PromptLM.IS_CHANGED(None, clip="clip", seed=None, prompt=prompt, unique_id="2") is False
    assert PromptLM.IS_CHANGED(None, clip="clip", seed=5, prompt=prompt, unique_id="2") is False


def test_prompt_lm_is_changed_keeps_cache_when_linked_text_unresolvable():
    chained = _linked_prompt({"text": ["9", 0]})

    assert PromptLM.IS_CHANGED(None, clip="clip", seed=None, prompt=chained, unique_id="2") is False
    assert PromptLM.IS_CHANGED(None, clip="clip", seed=None, prompt=None, unique_id="2") is False
    missing_upstream = _linked_prompt({"text": "static"})
    missing_upstream["2"]["inputs"]["text"] = ["99", 0]
    assert (
        PromptLM.IS_CHANGED(None, clip="clip", seed=None, prompt=missing_upstream, unique_id="2")
        is False
    )


def test_prompt_lm_is_changed_keeps_cache_for_chained_static_text():
    prompt = _chained_prompt("a cat")

    assert PromptLM.IS_CHANGED(None, clip="clip", seed=None, prompt=prompt, unique_id="3") is False


def test_prompt_lm_is_changed_forces_rerun_for_chained_dynamic_text():
    prompt = _chained_prompt("{red|blue|green}")

    result = PromptLM.IS_CHANGED(None, clip="clip", seed=None, prompt=prompt, unique_id="3")

    assert result != result


def test_prompt_lm_is_changed_sees_dynamic_text_behind_concatenated_branches():
    prompt = {
        "1": {"class_type": "PrimitiveStringMultiline", "inputs": {"value": "{red | green | blue}"}},
        "2": {
            "class_type": "StringConcatenate",
            "inputs": {"string_a": ["1", 0], "string_b": ["3", 0]},
        },
        "3": {
            "class_type": "StringConcatenate",
            "inputs": {"string_a": ["4", 0], "string_b": ["5", 0]},
        },
        "4": {"class_type": "TextMultiline", "inputs": {"text": ""}},
        "5": {"class_type": "PrimitiveString", "inputs": {"value": ""}},
        "6": {
            "class_type": "PromptLM",
            "inputs": {"text": ["2", 0], "clip": ["7", 0]},
        },
    }

    result = PromptLM.IS_CHANGED(None, clip="clip", seed=None, prompt=prompt, unique_id="6")

    assert result != result


def test_prompt_lm_is_changed_reads_graph_when_hidden_prompt_is_empty(monkeypatch):
    prompt = _linked_prompt({"text": "{red|blue|green}"})
    monkeypatch.setattr("py.nodes.prompt.get_current_prompt_graph", lambda: prompt)

    result = PromptLM.IS_CHANGED(None, clip="clip", seed=None, prompt={}, unique_id="2")

    assert result != result


def test_prompt_lm_is_changed_keeps_cache_with_linked_seed():
    prompt = _linked_prompt({"text": "{red|blue|green}"})
    prompt["2"]["inputs"]["seed"] = ["9", 0]

    assert PromptLM.IS_CHANGED(None, clip="clip", seed=None, prompt=prompt, unique_id="2") is False


def test_text_lm_is_changed_forces_rerun_for_linked_dynamic_text():
    prompt = _linked_prompt({"text": "__flower__"})

    result = TextLM.IS_CHANGED(None, seed=None, prompt=prompt, unique_id="2")

    assert result != result


def test_text_lm_is_changed_keeps_cache_for_linked_static_text():
    prompt = _linked_prompt({"text": "a plain static prompt"})

    assert TextLM.IS_CHANGED(None, seed=None, prompt=prompt, unique_id="2") is False


def test_text_lm_is_changed_keeps_cache_for_chained_static_text():
    prompt = _chained_prompt("a cat")

    assert TextLM.IS_CHANGED(None, seed=None, prompt=prompt, unique_id="3") is False


def test_text_lm_is_changed_forces_rerun_for_chained_dynamic_text():
    prompt = _chained_prompt("__flower__")

    result = TextLM.IS_CHANGED(None, seed=None, prompt=prompt, unique_id="3")

    assert result != result


def test_text_lm_is_changed_reads_graph_when_hidden_prompt_is_empty(monkeypatch):
    prompt = _linked_prompt({"text": "__flower__"})
    monkeypatch.setattr("py.nodes.text.get_current_prompt_graph", lambda: prompt)

    result = TextLM.IS_CHANGED(None, seed=None, prompt={}, unique_id="2")

    assert result != result


def test_text_lm_is_changed_keeps_cache_with_linked_seed():
    prompt = _linked_prompt({"text": "__flower__"})
    prompt["2"]["inputs"]["seed"] = ["9", 0]

    assert TextLM.IS_CHANGED(None, seed=None, prompt=prompt, unique_id="2") is False


def test_text_lm_process_accepts_hidden_inputs(monkeypatch):
    node = TextLM()

    class StubService:
        def expand_text(self, text, seed=None):
            return text

    monkeypatch.setattr("py.nodes.text.get_wildcard_service", lambda: StubService())

    assert node.process("hello", seed=None, prompt={}, unique_id="2") == ("hello",)


def test_prompt_lm_encode_accepts_hidden_inputs(monkeypatch):
    node = PromptLM()

    class StubService:
        def expand_text(self, text, seed=None):
            return text

    class StubEncoder:
        def encode(self, clip, prompt):
            return ("conditioning",)

    monkeypatch.setattr("py.nodes.prompt.get_wildcard_service", lambda: StubService())
    monkeypatch.setattr("nodes.CLIPTextEncode", lambda: StubEncoder(), raising=False)

    result = node.encode("hello", "clip", seed=None, prompt={}, unique_id="2")

    assert result == ("conditioning", "hello")


def test_prompt_lm_input_types_declare_hidden_prompt_inputs():
    hidden = PromptLM.INPUT_TYPES()["hidden"]

    assert hidden == {"prompt": "PROMPT", "unique_id": "UNIQUE_ID"}


def test_text_lm_input_types_declare_hidden_prompt_inputs():
    hidden = TextLM.INPUT_TYPES()["hidden"]

    assert hidden == {"prompt": "PROMPT", "unique_id": "UNIQUE_ID"}


def _install_stub_encoder(monkeypatch, expected_prompt):
    class StubEncoder:
        def encode(self, clip, prompt):
            assert clip == "clip"
            assert prompt == expected_prompt
            return ("conditioning",)

    monkeypatch.setattr("nodes.CLIPTextEncode", lambda: StubEncoder(), raising=False)


def test_prompt_lm_strips_comment_lines_before_expansion(monkeypatch):
    node = PromptLM()
    expand_calls = []

    class StubService:
        def expand_text(self, text, seed=None):
            expand_calls.append((text, seed))
            return "expanded text"

    monkeypatch.setattr("py.nodes.prompt.get_wildcard_service", lambda: StubService())
    _install_stub_encoder(monkeypatch, "artist style, expanded text")

    result = node.encode(
        "//Lighting\nSoft dim daylight\n\n//Pose\nStanding",
        "clip",
        seed=3,
        trigger_words1="artist style",
    )

    assert expand_calls == [("Soft dim daylight\n\nStanding", 3)]
    assert result == ("conditioning", "artist style, expanded text")


def test_prompt_lm_comment_only_text_keeps_trigger_words_clean(monkeypatch):
    node = PromptLM()

    class StubService:
        def expand_text(self, text, seed=None):
            assert text == ""
            return ""

    monkeypatch.setattr("py.nodes.prompt.get_wildcard_service", lambda: StubService())
    _install_stub_encoder(monkeypatch, "artist style")

    result = node.encode("// only a note", "clip", seed=None, trigger_words1="artist style")

    assert result == ("conditioning", "artist style")


def test_text_lm_strips_comment_lines_before_expansion(monkeypatch):
    node = TextLM()

    class StubService:
        def expand_text(self, text, seed=None):
            assert text == "city"
            return "expanded text"

    monkeypatch.setattr("py.nodes.text.get_wildcard_service", lambda: StubService())

    assert node.process("// note\ncity", seed=4) == ("expanded text",)


def test_prompt_lm_is_changed_ignores_dynamic_syntax_inside_comments():
    assert PromptLM.IS_CHANGED("// {red|blue}\nstatic text", clip="clip", seed=None) is False

    result = PromptLM.IS_CHANGED("// comment\n{red|blue}", clip="clip", seed=None)
    assert result != result


def test_text_lm_is_changed_ignores_dynamic_syntax_inside_comments():
    assert TextLM.IS_CHANGED("// __flower__\nstatic text", seed=None) is False

    result = TextLM.IS_CHANGED("// comment\n__flower__", seed=None)
    assert result != result


def test_prompt_lm_is_changed_keeps_cache_for_commented_linked_text():
    prompt = _linked_prompt({"text": "// {red|blue}\nstatic text"})

    assert PromptLM.IS_CHANGED(None, clip="clip", seed=None, prompt=prompt, unique_id="2") is False


def test_text_lm_is_changed_keeps_cache_for_commented_linked_text():
    prompt = _linked_prompt({"text": "// __flower__\nstatic text"})

    assert TextLM.IS_CHANGED(None, seed=None, prompt=prompt, unique_id="2") is False


def test_get_current_prompt_graph_reads_executing_prompt(monkeypatch):
    import server
    from py.utils.prompt_graph import get_current_prompt_graph

    prompt = _linked_prompt({"text": "{red|blue|green}"})
    executing_context = types.ModuleType("comfy_execution.utils")
    executing_context.get_executing_context = lambda: SimpleNamespace(
        prompt_id="prompt-1",
        node_id="2",
    )
    monkeypatch.setitem(sys.modules, "comfy_execution", types.ModuleType("comfy_execution"))
    monkeypatch.setitem(sys.modules, "comfy_execution.utils", executing_context)
    monkeypatch.setattr(
        server,
        "PromptServer",
        SimpleNamespace(
            instance=SimpleNamespace(
                prompt_queue=SimpleNamespace(
                    get_current_queue_volatile=lambda: (
                        [(0, "prompt-1", prompt, {}, [], {})],
                        [],
                    )
                )
            )
        ),
    )

    assert get_current_prompt_graph() == prompt
