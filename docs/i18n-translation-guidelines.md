# i18n Translation Guidelines

This document is the canonical set of conventions for translating LoRA Manager UI strings.
It applies to **human translators and AI agents** alike. Read it before editing anything in
`locales/`.

Source of truth: `locales/en.json` (11 locales; all locale files share the exact same key
structure).

Locales: `en`, `zh-CN`, `zh-TW`, `ja`, `ko`, `fr`, `de`, `es`, `ru`, `he` (RTL), `ar` (RTL).

**Community-maintained locales: `he` and `ar`.** This project does not translate them; their
existing translations are accepted as they are. New or reworded English strings stay
`[TODO: Translate] <English>` in those files (the sync script maintains them), and the marker is
stripped at load time — in the web UI (`static/js/i18n/todoPlaceholders.js`), in the server-rendered
templates (`py/services/server_i18n.py`) and in the ComfyUI widget layer (`web/comfyui/i18n.js`) —
so untranslated strings render in English instead of showing the placeholder. The list lives in
`COMMUNITY_MAINTAINED_LOCALES` in `scripts/sync_translation_keys.py`; a locale must be added in
both places (and to the sync targets). Do not add Hebrew or Arabic renderings to the term tables,
and never translate `he`/`ar` as part of a translation pass.

A community-maintained locale may keep a translation that no longer matches a reworded English
source: there is no review pass to catch it, and the accepted trade-off is an occasional
out-of-date label rather than blocking on a language the maintainers cannot read.

## Quick start

- New UI string: add the key to `locales/en.json` only, run `python scripts/sync_translation_keys.py`,
  then stop while the copy is in flux.
- When the feature owner asks for translations, the default scope is **only the keys added or
  reworded by the current change**, in the 8 maintained locales (`zh-CN`, `zh-TW`, `ja`, `ko`, `fr`,
  `de`, `es`, `ru`). Never translate `he`/`ar`.
- A full pending-backlog pass happens only when the owner explicitly asks for it. Run
  `python scripts/i18n_pending_report.py` first to check the scope; confirm unrelated pending keys
  with the owner before translating them.
- Preserve `{placeholders}` and HTML verbatim, apply the Recipe rule (R4) and the term maps, and do
  not reindent or reformat locale files. Feature-specific terminology lives in
  [i18n-terminology.md](i18n-terminology.md).
- Verify with `pytest tests/i18n` and `python scripts/i18n_pending_report.py`. Dated pass notes are
  archived in [i18n-translation-history.md](i18n-translation-history.md) and are not updated for
  every translation pass.

> Section map: §1 and §7 are below. §2 (term maps), §3 (hot-spots), §4 (placeholder deviations),
> §5 (offender matrix) and §6 (untranslated leftovers) are in
> [i18n-terminology.md](i18n-terminology.md); section numbers are unchanged so existing references
> still resolve.

## 1. Hard rules (do not violate)

### R1 — Key structure is sacred
- Only `locales/en.json` may add/remove/rename keys. All other locales must keep the exact
  same nested key set. `tests/i18n/test_i18n.py` enforces this.
- When a new UI string is added to `en.json`, run
  `python scripts/sync_translation_keys.py` (adds the missing keys to all locales with
  `[TODO: Translate]` placeholder copies) — **then stop**. Do NOT translate proactively:
  placeholders are the expected end state during feature development, and translations are
  filled in only when the feature owner explicitly asks (workflow details in §7).
- Never reorder, re-indent, or reformat a locale file "for tidiness". The sync script
  preserves formatting; manual reformatting creates noisy diffs.

### R2 — Placeholders and HTML must be preserved verbatim
- `{name}`-style placeholders must appear in the translation exactly as in `en.json`.
  Do not invent placeholders the source string does not have — the caller may not pass them
  (example bug: `zh-CN recipes.controls.import.downloadLocationPreview` added `{path}`; the
  template renders this key with no parameters, so the literal text `{path}` shows in the UI).
- `{{...}}` in a locale value is an escaped literal brace — keep it identical.
- Keep embedded HTML tags (e.g. `<strong>...</strong>`, `<code>...</code>`) intact.
  You may move the tag around the sentence if the target language needs different word order.

### R3 — Never translate or transliterate these
- Model types: **LoRA, Checkpoint, Embedding, Diffusion Model**
- Products/brands: **LoRA Manager, ComfyUI, CivitAI, CivArchive, HuggingFace, Ko-fi**
- Ecosystem names: **LyCORIS, DoRA**, trigger-adjacent jargon **Prompt, Workflow**
  (these are used as-is in the target-language SD community; see §2 in [i18n-terminology.md](i18n-terminology.md))
- Theme names: **Nord, Midnight, Monokai, Dracula, Solarized**

### R4 — The "Recipe" convention (the most important domain term)
Product intent: a *Recipe* records a **LoRA combination + generation parameters**
(prompt, seed, sampler, …) that reproduces an image style. The metaphor is a **cooking
recipe** — "follow it and you get a similar dish". It is **not** a menu, not a dish list,
not a prescription.

Decision per language — translate only into a word whose everyday primary meaning is a
cooking recipe; where that word would mislead users, **keep the English "Recipe(s)"**:

| Locale | Use | Never use |
|---|---|---|
| fr | **Recipe / Recipes** (keep English) | recette(s) — cooking reading is secondary and it was explicitly judged misleading |
| zh-CN / zh-TW | 配方 | 食谱 (reads as "food cookbook") |
| ja | レシピ | — (leftover English "Recipe" in `initialization.recipes.title` / `toast.recipes.recipeSaved` → translate) |
| ko | 레시피 | — |
| de | Rezept / Rezepte | — (cooking meaning dominant; prescription reading acceptable) |
| es | receta / recetas | — (cooking meaning dominant) |
| ru | рецепт / рецепты | — (leftover English "Recipe" in `initialization.recipes.title` / `toast.recipes.recipeSaved` → translate) |
| he | מתכון / מתכונים | — (cooking meaning dominant) |

Whatever the choice, **one concept = one noun within a locale**. Currently violated in:
- `fr` — "Recipe" (~97 keys, incl. nav) mixed with "recette" (~58 keys)
- `zh-CN` / `zh-TW` — 配方 (126/122 keys) mixed with 食谱 / 食譜 (14/17 keys, all in the
  *rematch* flow: `globalContextMenu.rematchRecipes.*`, `toast.recipes.rematch*`)
- `de` — "Rezept" (136 keys) mixed with leftover English "Recipe" (5 keys)
- `ja` / `ru` — leftover English "Recipe" in `initialization.recipes.title` ("Recipe Manager
  zu initialisieren" / «Инициализация Recipe Manager») and `toast.recipes.recipeSaved`

### R5 — One term, one rendering (within each locale)
Same source word must not be translated several ways in one file. Known offender areas
(see §5 in [i18n-terminology.md](i18n-terminology.md) for the full fix list): recipe, Checkpoint, Embedding, prompt, base model, preset,
workflow, hash, metadata, tags, bulk. Every locale currently mixes variants of at least one
of these — pick the preferred form in the §2 tables (in [i18n-terminology.md](i18n-terminology.md)) and normalize.

### R6 — Register consistency
- `zh-CN` / `zh-TW`: pick 你 or 您 once. Do not mix (zh-CN has 44×你 + 5×您; zh-TW has
  27×您 + 18×你).
- `de`: pick "du" or "Sie" once (currently 143×Sie + ~7×du).
- `es`: pick "tú" or "usted" once.

### R7 — Punctuation per script
- Full-width punctuation `：（）` is correct **only in CJK locales** (zh-CN, zh-TW, ja, ko).
- Latin/Cyrillic/Hebrew locales must use ASCII `: ()` — full-width colons leaked in there
  are machine-translation artifacts. Known: `fr toast.recipes.createError/createFailed`,
  `es toast.recipes.createError/createFailed` (e.g. "…de la receta：" should be "…de la receta:").
- `fr` apostrophes must be U+2019 `'` / ASCII `'`, never a straight double quote:
  `fr header.filter.allowSellingGeneratedContentTooltip` currently reads
  `vendre d"images` → fix to `d'images`. Do not mix `'` and `'` in one file (fr has 299 vs 15).
- Ellipsis: use ASCII `...` (project style). Don't introduce `…`.
- Keep the sentence-ending period/omission consistent with the source string where the
  language allows it.
- `he` is RTL: mix of Hebrew and Latin scripts is normal; keep Latin term ordering natural.

### R8 — No untranslated English leftovers
Full sentences left byte-identical to `en.json` are bugs (brand names and URL placeholders
are the exception). Every locale has them; see §6 in [i18n-terminology.md](i18n-terminology.md) for the per-locale checklist.
`[TODO: Translate]` placeholders are the sanctioned intermediate state during feature
development (see §7) — do not "fix" them unless the feature owner asked for translations.

### R9 — Mirror the source even when the source is wrong
If `en.json` itself contains an inconsistency (e.g. the `Civitai` vs `CivitAI` casing split,
or the `CivitArchive` typo in `modals.relinkCivitai.helpText.format4`), translate/transcribe
it as-is in your locale and instead **fix the source** in `en.json` (then propagate by
re-syncing and re-translating affected keys). Do not silently diverge in one locale only.

## 7. Workflow for agents and translators

### Adding a new UI string
1. Add the key to `locales/en.json` only.
2. Run `python scripts/sync_translation_keys.py` — it inserts the key into every other
   locale file (as a `[TODO: Translate]` placeholder) preserving formatting. It also refreshes
   the embedded English of a placeholder whose source was reworded.
3. **During feature development, stop here.** While the UI copy is still in flux, leave the
   `[TODO: Translate]` placeholders as-is — translating churning strings into every locale is
   wasted work. Placeholders are a normal intermediate state, not a bug.
4. Once the wording is final and the feature owner explicitly asks for translations, translate
   **only the keys added or reworded by the current change** in every maintained locale, applying
   R1–R9 and the term maps in [i18n-terminology.md](i18n-terminology.md). Skip the
   community-maintained locales: their placeholders are permanent and render as English.
5. Full pending-backlog pass (only when the owner explicitly requests it): run
   `python scripts/i18n_pending_report.py --all` first, report how many pending keys are unrelated
   to the change, and confirm scope before translating them. Then translate the maintained locales;
   leave `he`/`ar` alone.
6. If the new string introduces terminology, add it to the relevant section of
   [i18n-terminology.md](i18n-terminology.md). Do not add status entries or per-pass notes to the
   docs.

### Fixing a translation bug
1. Locate the key (dotted path) in the relevant locale file.
2. Check the corresponding `en.json` value and the actual caller (grep `static/js` or
   `web/comfyui` for the key) to learn which placeholders are passed.
3. Fix trivially; for normalization sweeps (e.g. "recette" → "Recipe"), do it file-wide for
   the offending keys only — do not touch unrelated lines.
4. If the bug is in `en.json` itself (R9), fix the source first, then re-sync and update all
   maintained locales.

### Verification
```bash
pytest tests/i18n                                  # key parity, layout, placeholder fallback
python scripts/i18n_pending_report.py              # pending counts per locale
python scripts/i18n_pending_report.py --locale zh-CN   # keys pending in one locale, with English source
python scripts/i18n_pending_report.py --fail-on-pending  # exit 1 if a maintained locale has pending keys
python scripts/sync_translation_keys.py --dry-run  # shows which keys would change
npm test                                           # frontend tests incl. i18n helpers
```

`pytest tests/i18n` checks structure only. Quality conventions in this document and in
[i18n-terminology.md](i18n-terminology.md) are not machine-enforced — a human/agent review pass is
required.

### Anti-patterns checklist
- [ ] Placeholders `{x}` / `{{x}}` differ from `en.json`
- [ ] Same source term translated 2+ ways in the same file (see §5 in [i18n-terminology.md](i18n-terminology.md))
- [ ] "Checkpoint" became a literal checkpoint; "recipe" became menu/prescription/food-cookbook
- [ ] Brand names translated or transliterated (LoRA, CivitAI, ComfyUI, …)
- [ ] Latin locale using full-width `：（）`; fr using `"` as apostrophe
- [ ] Mixed 你/您, du/Sie, tú/usted
- [ ] Full English sentences left behind (see §6 in [i18n-terminology.md](i18n-terminology.md))
- [ ] Register/typos/mojibake; source string is stale vs `en.json` (compare semantics, not
  just words)
