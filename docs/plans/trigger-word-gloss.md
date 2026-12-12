# Trigger-word gloss follow-ups

## Current baseline

The TriggerWord Toggle widget provides an optional, read-only gloss layer for
simple tags, groups, and the group editor. Glosses never enter `widget.value`,
workflow serialization, promoted subgraph state, or generated prompts.

The initial provider is Google Translate. Requests resolve proxies in this
order:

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

## Optional LLM provider

The existing AI Provider configuration can be reused through `LLMService`:
`is_configured()` checks the existing model/key/base-URL configuration, and
`chat_completion_json()` already provides structured OpenAI-compatible and
Ollama calls. No second credential store is needed.

The API plumbing is therefore relatively small, but the feature still needs:

- An explicit provider choice. Do not silently fall back to an LLM when Google
  fails, because that changes the data destination and may incur charges.
- Batched requests with stable item keys and a strict JSON response schema.
  Validate every returned item and preserve partial successes.
- Prompts that retain unknown names and model-specific tokens instead of
  inventing meanings. Mark LLM results with their actual source; mark contextual
  explanations as inferred when appropriate.
- Token limits, cost-aware batching, persistent caching, and tests across local
  and hosted models with different structured-output capabilities.
- The same proxy resolution used by Google requests. `LLMService` currently
  creates its own direct `aiohttp` sessions, so hosted providers need this
  compatibility work too; local Ollama does not need an Internet proxy.

An LLM option is most useful for context-aware explanations after model
metadata is available. Literal short-tag translation alone does not justify an
automatic LLM fallback.

## Later semantic enhancements

Wait for real usage feedback before adding model-author descriptions as prompt
context, AI-inferred explanations, or user-defined gloss aliases. These features
should build on the persistent cache and explicit provider/source model rather
than introducing another translation path.
