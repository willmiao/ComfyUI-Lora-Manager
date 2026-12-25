"""Strict pre-save validators for structured settings payloads.

These validators run in the HTTP settings update handler's pre-pass so a batch
containing an invalid template, path mapping, priority tag list or download root
rule is rejected atomically (before ``SettingsManager.set`` writes anything).

Unlike the fault-tolerant runtime normalizers (which silently drop malformed
rules for backwards compatibility), these validators report a concrete error
message so callers never receive ``success: true`` for silently lost data.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable, Mapping, Set
from typing import Any, Optional

from ..utils.constants import DOWNLOAD_ROOT_RULE_FOLDER_KEYS
from ..utils.root_paths import normalize_root_identity

logger = logging.getLogger(__name__)

FILENAME_TEMPLATE_PLACEHOLDERS: tuple[str, ...] = (
    "{model_name}",
    "{version_name}",
    "{base_model}",
    "{author}",
    "{first_tag}",
    "{hash_short}",
    "{original_name}",
)

PATH_TEMPLATE_PLACEHOLDERS: tuple[str, ...] = (
    "{base_model}",
    "{author}",
    "{first_tag}",
    "{model_name}",
    "{version_name}",
)

_FILENAME_TYPES = ("lora", "checkpoint", "embedding")
_PATH_TEMPLATE_TYPES = ("lora", "checkpoint", "unet", "embedding", "workflow", "wildcard", "other")

_FILENAME_INVALID_CHARS = re.compile(r'[/\\<>:"|?*\x00-\x1f]')
_PATH_INVALID_CHARS = re.compile(r'[\\<>:"|?*\x00-\x1f]')
_PLACEHOLDER_RE = re.compile(r"\{([^}]+)\}")


def _coerce_dict(value: Any, field_name: str) -> tuple[Optional[dict[str, Any]], Optional[str]]:
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except Exception:
            return None, f"{field_name} must be a JSON object"
        value = parsed
    if not isinstance(value, Mapping):
        return None, f"{field_name} must be an object"
    out: dict[str, Any] = {}
    for k, v in value.items():
        if not isinstance(k, str):
            return None, f"{field_name} keys must be strings"
        out[k] = v
    return out, None


def _check_placeholders(template: str, allowed: tuple[str, ...], label: str) -> Optional[str]:
    if template.count("{") != template.count("}"):
        return f"{label}: unbalanced braces '{{' and '}}' in template {template!r}"
    invalid = [f"{{{name}}}" for name in _PLACEHOLDER_RE.findall(template) if f"{{{name}}}" not in allowed]
    if invalid:
        return f"{label}: invalid placeholder {invalid[0]} (allowed: {', '.join(allowed)})"
    return None


def validate_filename_templates(value: Any) -> Optional[str]:
    """Validate ``download_filename_templates``; return error message or None.

    Empty template string is valid and means "keep original filename".
    """
    mapping, err = _coerce_dict(value, "download_filename_templates")
    if err:
        return err
    assert mapping is not None
    for key, raw in mapping.items():
        if key not in _FILENAME_TYPES:
            return f"download_filename_templates: unsupported model type {key!r}"
        if not isinstance(raw, str):
            return f"download_filename_templates.{key} must be a string"
        tpl = raw.strip()
        if not tpl:
            continue
        if len(tpl) > 200:
            return f"download_filename_templates.{key}: template is too long (max 200 characters)"
        if _FILENAME_INVALID_CHARS.search(tpl):
            return f"download_filename_templates.{key}: invalid characters (a filename cannot contain / \\ < > : \" | ? *)"
        ph_err = _check_placeholders(tpl, FILENAME_TEMPLATE_PLACEHOLDERS, f"download_filename_templates.{key}")
        if ph_err:
            return ph_err
    return None


def validate_path_templates(value: Any) -> Optional[str]:
    """Validate ``download_path_templates`` including traversal safety.

    Empty template string is valid (flat layout). Rejects ``..`` path segments,
    absolute/leading or trailing slashes, double slashes and illegal characters.
    """
    mapping, err = _coerce_dict(value, "download_path_templates")
    if err:
        return err
    assert mapping is not None
    for key, raw in mapping.items():
        if key not in _PATH_TEMPLATE_TYPES:
            return f"download_path_templates: unsupported model type {key!r}"
        if not isinstance(raw, str):
            return f"download_path_templates.{key} must be a string"
        tpl = raw.strip()
        if not tpl:
            continue
        if len(tpl) > 240:
            return f"download_path_templates.{key}: template is too long (max 240 characters)"
        if _PATH_INVALID_CHARS.search(tpl):
            return f"download_path_templates.{key}: invalid characters (cannot contain < > : \" | ? * or backslash)"
        if tpl.startswith("/") or tpl.endswith("/"):
            return f"download_path_templates.{key}: cannot start or end with '/'"
        if "//" in tpl:
            return f"download_path_templates.{key}: double slashes '//' are not allowed"
        segments = tpl.split("/")
        if any(seg == ".." for seg in segments):
            return f"download_path_templates.{key}: '..' path traversal segments are not allowed"
        if any(seg.strip() in ("", ".") for seg in segments):
            return f"download_path_templates.{key}: path segments cannot be empty or '.'"
        ph_err = _check_placeholders(tpl, PATH_TEMPLATE_PLACEHOLDERS, f"download_path_templates.{key}")
        if ph_err:
            return ph_err
    return None


def validate_base_model_path_mappings(value: Any) -> Optional[str]:
    """Validate ``base_model_path_mappings`` ({base_model: single_folder_name})."""
    mapping, err = _coerce_dict(value, "base_model_path_mappings")
    if err:
        return err
    assert mapping is not None
    for key, raw in mapping.items():
        if not isinstance(raw, str):
            return f"base_model_path_mappings[{key!r}] must be a string"
        folder = raw.strip()
        if not key.strip():
            return "base_model_path_mappings: base model name cannot be empty"
        if not folder or folder in (".", ".."):
            return f"base_model_path_mappings[{key!r}]: folder name cannot be empty or '.'/'..'"
        if len(folder) > 120:
            return f"base_model_path_mappings[{key!r}]: folder name is too long (max 120 characters)"
        if re.search(r'[/\\<>:"|?*\x00-\x1f]', folder) or folder.endswith((".", " ")):
            return f"base_model_path_mappings[{key!r}]: folder name must be a single folder segment without path separators or illegal characters"
    return None


def _split_priority_entries(raw: str) -> list[str]:
    parts: list[str] = []
    for line in raw.split("\n"):
        for chunk in line.split(","):
            t = chunk.strip()
            if t:
                parts.append(t)
    return parts


def _parse_canonical(entry: str) -> str:
    canonical = entry
    open_idx = entry.find("(")
    if open_idx != -1:
        if not entry.endswith(")"):
            canonical = entry.replace("(", "").replace(")", "")
        else:
            canonical = entry[:open_idx]
    return canonical.strip()


def validate_priority_tag_string(raw: str, label: str) -> Optional[str]:
    """Port of classic validatePriorityTagString with strict paren balance."""
    if not isinstance(raw, str):
        return f"{label} must be a string"
    entries = _split_priority_entries(raw)
    seen: set[str] = set()
    for idx, entry in enumerate(entries, start=1):
        if entry.count("(") != entry.count(")"):
            return f"{label}: unbalanced parentheses at entry #{idx} ({entry!r})"
        if "(" in entry and not entry.endswith(")"):
            return f"{label}: missing closing ')' at entry #{idx} ({entry!r})"
        canonical = _parse_canonical(entry)
        if not canonical:
            return f"{label}: missing canonical tag name at entry #{idx}"
        norm = canonical.lower()
        if norm in seen:
            return f"{label}: duplicate priority tag {canonical!r} at entry #{idx}"
        seen.add(norm)
    return None


def validate_priority_tags(value: Any) -> Optional[str]:
    """Validate ``priority_tags`` ({lora|checkpoint|embedding: string})."""
    mapping, err = _coerce_dict(value, "priority_tags")
    if err:
        return err
    assert mapping is not None
    for key, raw in mapping.items():
        if not key.strip():
            return "priority_tags: model type key cannot be empty"
        if not isinstance(raw, str):
            return f"priority_tags.{key} must be a string"
        msg = validate_priority_tag_string(raw, f"priority_tags.{key}")
        if msg:
            return msg
    return None


def validate_download_root_rules(
    value: Any,
    allowed_roots_for: Callable[[str], Set[str]],
    supported_base_models: Optional[Set[str]] = None,
) -> Optional[str]:
    """Validate ``download_root_rules`` strictly to prevent silent rule drops.

    Mirrors ``SettingsManager.normalize_download_root_rules`` filtering rules,
    turning each silent drop into a concrete validation error.
    """
    mapping, err = _coerce_dict(value, "download_root_rules")
    if err:
        return err
    assert mapping is not None

    for key, raw_rules in mapping.items():
        if key not in DOWNLOAD_ROOT_RULE_FOLDER_KEYS:
            return f"download_root_rules: unsupported model type key {key!r}"
        if not isinstance(raw_rules, list):
            return f"download_root_rules.{key} must be a list of rules"
        for idx, rule in enumerate(raw_rules, start=1):
            label = f"download_root_rules.{key}[{idx - 1}]"
            if not isinstance(rule, Mapping):
                return f"{label}: rule must be an object"
            match_type = rule.get("match_type")
            if match_type not in ("base_model", "tag"):
                return f"{label}: match_type must be 'base_model' or 'tag'"
            raw_match = rule.get("match")
            if not isinstance(raw_match, list) or isinstance(raw_match, (str, bytes)):
                return f"{label}: match must be a list of strings"
            tokens: list[str] = []
            for item in raw_match:
                if not isinstance(item, str):
                    return f"{label}: match entries must be strings"
                t = item.strip()
                if t:
                    tokens.append(t)
            if not tokens:
                return f"{label}: match must contain at least one non-empty value"
            if match_type == "base_model" and supported_base_models is not None:
                unknown = [t for t in tokens if t not in supported_base_models]
                if unknown:
                    return f"{label}: unknown base model {unknown[0]!r} (choose from the base model vocabulary or use tag rules)"
            root = rule.get("root")
            if not isinstance(root, str) or not root.strip():
                return f"{label}: root must be a non-empty path string"
            root_norm = normalize_root_identity(root.strip())
            allowed = set(allowed_roots_for(key))
            if root_norm not in allowed:
                return f"{label}: root {root.strip()!r} is not a configured root for {key}"
    return None
