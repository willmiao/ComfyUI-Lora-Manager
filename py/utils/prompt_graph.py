from __future__ import annotations

from typing import Any


def get_current_prompt_graph() -> dict[str, Any] | None:
    """Return the prompt graph for the node currently being fingerprinted.

    ComfyUI calls ``IS_CHANGED`` without its ``dynprompt`` argument, so a node's
    hidden ``PROMPT`` input arrives as an empty dict. The executing node
    context and the prompt queue still expose the original graph.
    """

    try:
        from comfy_execution.utils import get_executing_context
        from server import PromptServer
    except Exception:
        return None

    try:
        context = get_executing_context()
        if context is None:
            return None
        server = getattr(PromptServer, "instance", None)
        queue = getattr(server, "prompt_queue", None)
        if queue is None:
            return None
        get_running = getattr(queue, "get_current_queue_volatile", None)
        if get_running is not None:
            running, _ = get_running()
        else:
            running, _ = queue.get_current_queue()
    except Exception:
        return None

    if not isinstance(running, (list, tuple)):
        return None
    for item in running:
        if not isinstance(item, (list, tuple)) or len(item) < 3:
            continue
        if item[1] != context.prompt_id:
            continue
        prompt = item[2]
        if isinstance(prompt, dict):
            return prompt
    return None


__all__ = ["get_current_prompt_graph"]
