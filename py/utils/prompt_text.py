"""Prompt text preprocessing shared by the PromptLM and TextLM nodes."""

from __future__ import annotations

import re

# Comment lines are removed together with the line break they leave behind.
# Runs of three or more line breaks then collapse to one blank line so the
# remaining prompt blocks do not drift apart visually.
_BLANK_LINE_RUN = re.compile(r"\n{3,}")


def is_comment_line(line: str) -> bool:
    """Return True when a prompt line is a ``//`` comment."""

    return line.lstrip().startswith("//")


def strip_prompt_comments(text: str) -> str:
    """Return ``text`` without its ``//`` comment lines.

    A prompt line whose first non-whitespace characters are ``//`` is a
    comment: notes and section headers can stay in the node's text widget
    without spending tokens, affecting the image, or forcing wildcard
    re-expansion. An inline ``//`` is ordinary text — prompts can legitimately
    contain it (URLs) and only a whole-line marker is unambiguous.

    Text with no comment line is returned unchanged, so whitespace and line
    breaks survive exactly as typed.
    """

    if not isinstance(text, str) or "//" not in text:
        return text

    lines = text.splitlines()
    kept = [line for line in lines if not is_comment_line(line)]
    if len(kept) == len(lines):
        return text

    return _BLANK_LINE_RUN.sub("\n\n", "\n".join(kept)).strip()


__all__ = ["is_comment_line", "strip_prompt_comments"]
