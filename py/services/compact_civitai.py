from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any, Optional


_MISSING = object()


def _pack_value(value: Any) -> Any:
    if isinstance(value, bytes):
        return value
    if isinstance(value, (dict, list, tuple)):
        return json.dumps(
            value, ensure_ascii=False, separators=(",", ":")
        ).encode("utf-8")
    return value


def _unpack_value(value: Any) -> Any:
    if isinstance(value, bytes):
        return json.loads(value.decode("utf-8"))
    return value


class CompactCivitaiPayload(dict):
    """A dict-compatible payload whose nested values are stored as JSON bytes."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        dict.__init__(self)
        self.update(*args, **kwargs)

    @staticmethod
    def from_value(value: Any) -> Any:
        if isinstance(value, CompactCivitaiPayload) or not isinstance(value, dict):
            return value
        return CompactCivitaiPayload(value)

    def __getitem__(self, key: Any) -> Any:
        raw = dict.__getitem__(self, key)
        value = _unpack_value(raw)
        if isinstance(raw, bytes):
            # Direct indexing may be followed by an in-place nested mutation.
            # Expand only that field so the mutation remains visible.
            dict.__setitem__(self, key, value)
        return value

    def get(self, key: Any, default: Any = None) -> Any:
        raw = dict.get(self, key, _MISSING)
        if raw is _MISSING:
            return default
        return _unpack_value(raw)

    def __setitem__(self, key: Any, value: Any) -> None:
        dict.__setitem__(self, key, _pack_value(value))

    def setdefault(self, key: Any, default: Any = None) -> Any:
        if key in self:
            return self[key]
        self[key] = default
        return default

    def update(self, *args: Any, **kwargs: Any) -> None:
        if len(args) > 1:
            raise TypeError(f"update expected at most 1 argument, got {len(args)}")
        if args:
            source = args[0]
            items = source.items() if isinstance(source, Mapping) else source
            for key, value in items:
                self[key] = value
        for key, value in kwargs.items():
            self[key] = value

    def items(self):
        return {key: self.get(key) for key in dict.keys(self)}.items()

    def values(self):
        return {key: self.get(key) for key in dict.keys(self)}.values()

    def copy(self) -> dict[Any, Any]:
        return dict(self.items())

    def pop(self, key: Any, default: Any = _MISSING) -> Any:
        if default is _MISSING:
            raw = dict.pop(self, key)
        else:
            raw = dict.pop(self, key, _MISSING)
            if raw is _MISSING:
                return default
        return _unpack_value(raw)

    def popitem(self) -> tuple[Any, Any]:
        key, raw = dict.popitem(self)
        return key, _unpack_value(raw)

    def __ior__(self, other: Any):
        self.update(other)
        return self

    def __eq__(self, other: Any) -> bool:
        if not isinstance(other, Mapping):
            return NotImplemented
        return self.copy() == dict(other.items())

    def __ne__(self, other: Any) -> bool:
        result = self.__eq__(other)
        if result is NotImplemented:
            return NotImplemented
        return not result

    def __repr__(self) -> str:
        return repr(self.copy())


def compact_civitai_payload(value: Optional[dict]) -> Optional[dict]:
    if value is None:
        return None
    return CompactCivitaiPayload.from_value(value)
