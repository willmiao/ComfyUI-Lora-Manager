# Design QA — Model Detail task-first Overview implementation

final result: passed

## Source visual truth and implementation captures

- Source visual target: `/tmp/lm-capability-design/lora.png` (approved LoRA Model Detail design specimen, rendered from `/tmp/lm-capability-design/lora.html` at `1440×1024`, DPR 1, dark theme). Also used session constraints for unchanged shell / non-Overview tabs.
- Implementation captures (browser-rendered actual Vue SPA):
  - Matched-content Overview: `/tmp/lm-impl-qa/impl-melkor-matched-1440.png` — real user library `Melkor Mancin Style` metadata via read-only GET, with sample usage/notes and 22 trigger phrases injected in browser memory to match the reference state. All non-GET requests fulfilled locally and never reached the real backend.
  - Isolated sandbox Overview: `/tmp/lm-impl-qa/impl-detail-clean-1440.png` (dark) and `/tmp/lm-impl-qa/fresh-light-detail.png` (light).
  - Non-Overview tabs: `/tmp/lm-impl-qa/fresh-versions-tab.png`, `/tmp/lm-impl-qa/fresh-examples-tab.png`.
  - Mobile: `/tmp/lm-impl-qa/impl-mobile.png`.
- Combined side-by-side comparisons (inspected via image viewer):
  - `/tmp/lm-impl-qa/compare-approved-lora-final.png` (source vs implementation)
  - `/tmp/lm-impl-qa/compare-before-after-final.png` (user session-2 original screenshot vs new implementation)

## Viewport, dimensions, density normalization, states

- Viewport `1440×1024` CSS px, source `1440×1024` px, implementation `1440×1024` px, `devicePixelRatio: 1` (no pixel resizing in pixel comparisons; combined contact sheet scales both thumbnails equally for viewing).
- State: dark theme, `Overview` active, default reading mode; additional states captured/tested: light theme, `2560×1353` (2K), `390×844` mobile touch, inline editor open / Escape cancelled / validation error / saved, lazy hash `Calculate` state, non-Overview `Examples` and `Versions` tabs.

## Required fidelity surfaces checked

- Fonts and typography: Inter + JetBrains Mono from project packages. H1 is semantic `model_name` (`22px / 600`, not affected by card `model_name_display`); filename stem is mono 12.5px without extension; labels 12–13.5px; Usage labels/values have real visual gap and explicit text space; hashes are quiet `10px` labels + `11.5px` values.
- Spacing and layout rhythm:
  - Implementation shell: `1264×884` at `x=88, y=70`; left Showcase width `580px` unchanged (only desktop height increased from 828 to 884 so the denser Overview fits).
  - Matched state geometry: `inspector.scrollHeight === inspector.clientHeight === 882` (no vertical scrollbar), hash footnote is one line (`h=31px`) with `bottom=929.7` vs inspector bottom `953` (~23px bottom clearance).
  - Edit icons align on the right edge of context rows, Usage strip, Trigger module and Notes. Delete sits in the `ml-auto` right cluster immediately after License icons.
- Colors and tokens: existing `--lm-*` tokens used in dark and light themes. License icons use legacy Tabler SVG mask assets with semantic green/red tones and respect `use_new_license_icons`. Delete is neutral text/border/transparent bg by default and turns danger red only on hover/focus.
- Image quality and assets: uses existing model preview and example images (no placeholder replacement or custom drawn artwork); Lucide icons used for standard controls; `GripVertical` appears only in trigger edit mode.
- Copy and content: removed `THE LOOK`, `Generated with …`, header Copy syntax, header full Edit metadata button and redundant `More` copy menu, status footer `In library · …` and repeated `Generated with`. Kept rich Overview text accessible: version `About this version` with measured ~4-line Show more, model-level `Model Description` in a native collapsed `<details>` disclosure.

## Scope constraints applied (intentional differences from reference board)

Per explicit user instruction ("不要大动 showcase 区域和 非overview 已有tabs"):
1. Kept Showcase width `580px` and sheet width `1264px` (reference board used a 500px showcase and 1320px shell), and kept the Showcase stage, filmstrip, caption provenance row and fixed-height context slot intact. Only removed `THE LOOK`, the empty preview-context filler, `Generated with …`, and the duplicate Base model label beside the showcase counter.
2. Kept existing top tabs `Overview / Examples / Versions` and kept the Examples and Versions template blocks byte-for-byte identical to `HEAD` (verified via script comparing `git show HEAD:...` slices). Because no new `Model Description` top tab was added, model-level description remains available inside Overview in a collapsed `<details>` block instead of being dropped.
3. `resourceKind` prop + `overviewCapabilityFlags()` centralize slot mount rules (LoRA Usage Tips + full Trigger Words; Embedding compact trigger strip only when non-empty; Usage Tips omitted for non-LoRA). Heavy Checkpoint `Sampling Presets` and Wildcard `Wildcard Keys` Vue domain panels are not fabricated in this LoRA-page slice; the default `resourceKind` is `'loras'` and future pages pass their kind when mounting their own domain components.

## Findings (final pass)

No actionable P0, P1 or P2 findings remain.

## Comparison and verification history

1. Initial implementation run on isolated sandbox (`8201`):
   - Functional writes passed except script read Usage card before query refetch settled (sidecar already had `strength: 0.78`), and trigger restore test used CSS `[value=...]` attribute selector instead of live input property.
   - Layout P2: hash footnote wrapped to 2 lines (`57px`), causing ~29px inspector scroll.
   - Fixes: reorder `saveInlineEdit` to `await Promise.allSettled(invalidateQueries)` before closing inline editor (eliminates stale-value flash while keeping Save busy); tightened hash label/value gaps and copy icon width; made test selector query live input `.value` and use unique idempotent marker phrase.
2. Matched-data screenshot on Vite preview (`5174`):
   - Found P2 rich-text collapse conflict (`-webkit-line-clamp` + `max-height` cut the 4th bullet half-height in light theme), narrow-screen tag row could push `Add tag` out, and `<details>` row reduced bottom hash clearance to ~3px.
   - Fixes: pure `max-height:88px` with bottom gradient fade wrapper for rich HTML; tag cap 4 + `shrink` chips with non-shrinking actions; Usage order `Strength → Clip Skip → Range` with en-dash compact range; uniform ~26px section spacing reduction; removed duplicate Base label beside showcase counter.
3. Final pass: matched metrics `insScroll=882`, `insClient=882`, `hash h=31`, `hash bottom=929.7`, `usageTexts = [Strength 0.8, Clip Skip 2, Range 0.75–0.95]`, `errs=[]`.

## Live integration checks performed (and safety boundaries)

- Sandbox (`http://127.0.0.1:8201`, all settings/model/example paths asserted under `/tmp/lm-ux-sandbox`, alongside sidecars on dummy model copies):
  - Non-bulk card untouched (`badgeSlot === 'top-left'`, overlay cover title present).
  - Notes draft survives switching to Examples and back (`inputValue` unchanged while Overview `v-if` unmounted), Esc cancels draft without closing detail.
  - Trigger phrase containing an internal comma added via phrase input, saved to real sandbox API, then removed via UI and saved back to clean count.
  - Usage Tips invalid strength `'abc'` shows inline error and keeps editor open; valid `'0.78'` saves and updates card.
  - Filename invalid character error keeps editor open; real sandbox disk rename to `*_renamecheck` verified new file on disk, then UI rename back restored original file and removed temp file.
  - Real browser clipboard readback after clicking hash copy matched full SHA256.
  - `Examples` and `Versions` panels visible and working; mobile `390×844` `docW == innerW == 390`; `pageErrors == []`.
- Real-library preview (`http://127.0.0.1:5174`, Vite proxy to `8188`): automated checks intercepted **all non-GET requests** locally so real settings and metadata were never written during capture/testing.

## Automated tests and build

- `webui` `npm test`: **87 files, 771 tests passed** (includes new tests for inline field editors, trigger chip-mode edit with internal commas, Usage validation/save, rename, on-demand hash, license icons, inline helpers, capability flags).
- `webui` `npm run typecheck` and `npm run build`: passed; `static/webui/` production bundle updated.
- Classic root JS tests (`npm run test:js`, run with temporary `node_modules` symlink cleaned up afterward): **280 files, 2748 tests passed**.
- `python -m pytest tests/i18n/test_i18n.py tests/i18n/test_server_i18n.py -q`: **26 passed** (ran on the 28-key locale sync; a final 1-key sync `rangeShort` passed `test_i18n.py`).
- `git diff --check`: clean.

## Residual limits

- Subjective look-and-feel approval belongs to the user.
- Browser verification used headless Chromium with an isolated profile because the in-app Browser runtime exposed only an unavailable MCP Apps tab container and the Chrome DevTools MCP profile was locked by an earlier session.
- Non-Overview sandbox screenshots have some un-cached remote example thumbnails from the synthetic fixture; those panels' template code was not modified.
