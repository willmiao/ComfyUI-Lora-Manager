"""Result types returned by LoRA compatibility adapters."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class LoraPreparation:
    """A LoRA state dict prepared for the connected model.

    ``report`` is informational (a remap happened and was applied).
    ``warning`` is user-facing and means the LoRA cannot meaningfully apply to
    the connected model, so the loader should surface it and load unchanged.
    """

    state_dict: dict[str, Any]
    report: str | None = None
    warning: str | None = None
