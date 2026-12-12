# Trigger-word gloss follow-ups

## Current baseline

The TriggerWord Toggle widget provides an optional, read-only gloss layer for
simple tags, groups, and the group editor. Glosses never enter `widget.value`,
workflow serialization, promoted subgraph state, or generated prompts.

The ComfyUI setting `loramanager.trigger_gloss_provider` explicitly selects
Google Translate or AI Provider. Providers never fall back to each other
automatically, and frontend/backend caches are separated by provider. Google
requests resolve proxies in this order:

1. LoRA Manager's application proxy, when enabled and configured.
2. The operating system or environment proxy reported by `getproxies()`.
3. A direct connection when no proxy applies.

HTTP and SOCKS proxies use the shared helpers in `py/utils/proxy.py`. Provider
failures are distinct from a tag having no reliable meaning: network, timeout,
rate-limit, and invalid-response results retain a machine-readable reason. The
toolbar reports provider failures once and offers a shared retry. Manual retry
clears a network cooldown but does not bypass a provider's rate-limit cooldown;
changing the effective proxy also clears a retryable network cooldown.

## Next: local reliability and useful context

Prioritize these over adding more online providers:

- Add a license-compatible local Danbooru dictionary for common tags.
- Persist successful glosses in LoRA Manager's own cache directory. Do not
  write model sidecars, `.civitai.info` files, or workflows.
- Key persistent entries by normalized source text, target language, provider,
  and result-schema version. Keep failures short-lived rather than persistent.
- Add cache inspection and clearing, plus an explicit local-only mode.
- Add reliable category, Wiki, and model-description links for characters,
  artists, franchises, and model-specific trigger words. Do not infer that every
  unchanged token is a proper noun.

The expected outcome is that common tags remain useful offline and repeated
sessions do not depend on a remote provider.

## LLM provider

The AI Provider option reuses `LLMService` and its existing model/key/base-URL
configuration, including OpenAI-compatible providers and Ollama. It sends at
most 25 tags per request with stable item keys, validates every returned item,
and preserves valid results when another item is missing or malformed. AI
failures never invoke Google.

LLM results use `source: "llm"`, while unchanged and unavailable remain
non-translated outcomes. Selecting AI without a usable configuration returns an
explicit configuration error. Hosted LLM completion requests use the shared
proxy helpers; local Ollama requests bypass Internet proxies.

Future LLM work should focus on context-aware explanations after model metadata
is available. Mark contextual explanations as inferred when appropriate, and
keep literal translation distinct from speculation. Persistent caching remains
important for cost control, and structured-output behavior needs coverage across
the local and hosted models users actually configure.

## Later semantic enhancements

Wait for real usage feedback before adding model-author descriptions as prompt
context, AI-inferred explanations, or user-defined gloss aliases. These features
should build on the persistent cache and explicit provider/source model rather
than introducing another translation path.
