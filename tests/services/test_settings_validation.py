"""Unit tests for strict structured-settings pre-save validators."""

from __future__ import annotations

import json

from py.services.settings_validation import (
    validate_base_model_path_mappings,
    validate_download_root_rules,
    validate_filename_templates,
    validate_path_templates,
    validate_priority_tag_string,
    validate_priority_tags,
)


class TestFilenameTemplates:
    def test_empty_templates_valid(self) -> None:
        assert validate_filename_templates({"lora": "", "checkpoint": "", "embedding": ""}) is None
        assert validate_filename_templates({}) is None

    def test_valid_placeholders_pass(self) -> None:
        tpl = "{model_name}-{version_name}-{base_model}-{author}-{first_tag}-{hash_short}-{original_name}"
        assert validate_filename_templates({"lora": tpl}) is None

    def test_path_separator_and_illegal_chars_rejected(self) -> None:
        for bad in ("sub/dir", "a\\b", 'a:b', 'a?b', 'a*b', 'x<y'):
            assert validate_filename_templates({"lora": bad}) is not None, bad

    def test_unknown_placeholder_and_unbalanced_braces_rejected(self) -> None:
        assert "invalid placeholder" in (validate_filename_templates({"lora": "{unknown_thing}"}) or "")
        assert validate_filename_templates({"lora": "{model_name"}) is not None

    def test_non_dict_and_unknown_type_rejected(self) -> None:
        assert validate_filename_templates("not json") is not None
        assert validate_filename_templates({"recipe": "x"}) is not None

    def test_json_string_dict_accepted(self) -> None:
        assert validate_filename_templates(json.dumps({"lora": "{model_name}"})) is None


class TestPathTemplates:
    def test_valid_templates_and_flat_allowed(self) -> None:
        assert validate_path_templates({}) is None
        assert validate_path_templates({"lora": "{base_model}/{first_tag}", "other": ""}) is None
        assert validate_path_templates({"checkpoint": "{author}/{model_name}"}) is None

    def test_traversal_and_absolute_paths_rejected(self) -> None:
        for bad in (
            "../outside",
            "base/../escape",
            "a/..",
            "/absolute/path",
            "relative/trailing/",
            "a//b",
            "C:evil",
            "a\\b",
        ):
            err = validate_path_templates({"lora": bad})
            assert err is not None, bad

    def test_illegal_chars_and_unknown_placeholder_rejected(self) -> None:
        assert validate_path_templates({"lora": 'a<b'}) is not None
        assert validate_path_templates({"lora": "{bogus}/x"}) is not None


class TestBaseModelPathMappings:
    def test_valid_single_folder_values(self) -> None:
        assert validate_base_model_path_mappings({"Flux.1 D": "Flux", "SDXL 1.0": "SDXL"}) is None

    def test_traversal_and_separators_rejected(self) -> None:
        for bad in ("../x", "..", ".", "a/b", "a\\b", "x/y/z", "trailing."):
            assert validate_base_model_path_mappings({"Flux": bad}) is not None, bad

    def test_empty_key_rejected(self) -> None:
        assert validate_base_model_path_mappings({"  ": "Flux"}) is not None


class TestPriorityTags:
    def test_valid_entries_pass(self) -> None:
        raw = "character (char|girl), concept, style\nquality (masterpiece)"
        assert validate_priority_tags({"lora": raw, "checkpoint": "style"}) is None
        assert validate_priority_tag_string("", "lora") is None

    def test_missing_paren_duplicate_and_empty_canonical_rejected(self) -> None:
        assert validate_priority_tag_string("character (char|girl", "lora") is not None
        assert validate_priority_tag_string("Character, character", "lora") is not None
        assert validate_priority_tag_string("(alias1|alias2)", "lora") is not None
        assert validate_priority_tag_string("a(b)c", "lora") is not None

    def test_non_string_values_rejected(self) -> None:
        assert validate_priority_tags({"lora": ["character"]}) is not None


class TestDownloadRootRules:
    def setup_method(self) -> None:
        self.allowed = {
            "loras": {"/data/loras", "/extra/loras"},
            "checkpoints": {"/data/ckpt"},
            "unet": set(),
            "embeddings": set(),
        }

    def _validate(self, payload: dict) -> str | None:
        return validate_download_root_rules(
            payload,
            lambda k: self.allowed.get(k, set()),
            supported_base_models={"Flux.1 D", "SDXL 1.0"},
        )

    def test_valid_rules_pass(self) -> None:
        payload = {
            "loras": [
                {"match_type": "base_model", "match": ["Flux.1 D"], "root": "/data/loras"},
                {"match_type": "tag", "match": ["anime", "style"], "root": "/extra/loras"},
            ],
            "checkpoints": [],
        }
        assert self._validate(payload) is None

    def test_unknown_root_rejected_instead_of_silent_drop(self) -> None:
        payload = {"loras": [{"match_type": "tag", "match": ["anime"], "root": "/not/configured"}]}
        err = self._validate(payload)
        assert err is not None and "not a configured root" in err

    def test_unknown_match_type_unknown_key_empty_match_and_unknown_base_model_rejected(self) -> None:
        assert self._validate({"loras": [{"match_type": "tag", "match": [], "root": "/data/loras"}]}) is not None
        assert self._validate({"loras": [{"match_type": "folder", "match": ["x"], "root": "/data/loras"}]}) is not None
        assert self._validate({"unknown_type": []}) is not None
        assert self._validate({"loras": [{"match_type": "base_model", "match": ["NotARealBaseModelXYZ"], "root": "/data/loras"}]}) is not None
