"""fails on 5c1a1b6d: a site-supplied Description is stored unescaped in civitai.description.

Copy into tests/services/. ModelModal.js ("About this version") interpolates
civitai.description into a template assigned with innerHTML, so the stored value
must already be escaped/sanitized (or the renderer must sanitize it).
"""
from unittest import mock
import pytest
from py.services.agent.post_processor import PostProcessor
from py.services.model_sources import ModelCardContext

PAYLOAD = "Great model <img src=x onerror=console.log('LM-MARKER-3')>"


@pytest.mark.asyncio
@pytest.mark.parametrize("llm_short", ["", PAYLOAD])
async def test_site_description_paths(llm_short):
    meta = {"from_civitai": False, "source_platform": "modelscope",
            "source_url": "https://modelscope.cn/models/user/repo"}
    llm = {"base_model": "", "trigger_words": [], "short_description": llm_short, "tags": [],
           "recommended_width": 0, "recommended_height": 0, "preview_url": "", "confidence": "medium"}
    with (
        mock.patch("py.metadata_ops.apply_metadata_updates") as mock_apply,
        mock.patch("py.metadata_ops.download_preview") as mock_dl,
        mock.patch("py.metadata_ops.refresh_cache"),
    ):
        mock_dl.return_value = None
        await PostProcessor().process(
            skill_name="enrich_hf_metadata", model_path="/p.safetensors", llm_output=llm,
            metadata=dict(meta), readme_content="", source_context=ModelCardContext(description=PAYLOAD),
        )
    applied = mock_apply.call_args[0][1]
    print(f"RETEST| llm_short={llm_short!r}")
    print(f"RETEST|   modelDescription      = {applied.get('modelDescription')!r}")
    stored = (applied.get("civitai") or {}).get("description") or ""
    print(f"RETEST|   civitai.description   = {stored!r}")
    assert "<img" not in stored.lower()
