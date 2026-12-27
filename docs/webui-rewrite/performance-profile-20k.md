# WebUI rewrite — 20k Library Performance Profile (Classic vs New) and Fixes

Date: 2026-12-27
Branch: `feature/webui-rewrite`
Scope: LoRA library (20,000 models) and Recipes library (20,000 recipes), Classic UI (`?ui=legacy`) vs New UI (`?ui=next`) served from the same branch and backend.

## 1. Summary

At 20,000 models the New UI is faster and far more capable than Classic in several core areas — continuous scrolling (60 FPS vs ~30 FPS), instant deep scrollbar jumps (~50–115 ms vs Classic rendering **zero cards** for 15+ s), Model Detail next/previous stepping (~80 ms vs ~162 ms per step), first-load transferred JS (~1,114 KB vs ~2,575 KB on the wire), and Recipes masonry FPS (60 vs ~30 FPS with virtualized DOM and zero overlaps). Both UIs showed no memory leak in a post-GC soak test.

Profiling also exposed concrete New UI (and shared backend) problems that smaller/unfiltered benchmarks miss. Two fix commits on this branch address them:

- `485d1aa3` — *pre-profile baseline* for the Classic vs New comparison below. Fixed Recipes masonry virtualization (was non-virtualized and driven by a hidden grid's window range), window-slice semantics in detail next/previous and bulk-selection "outside filter" badge, and over-broad TanStack Query invalidation (`[apiPrefix]` used to refetch `updates-count`, facets and roots on unrelated metadata edits).
- `400c5c49` — *fixes found by this profile and verified by re-running it*:
  1. Fast scrollbar drag fired **~239 `/list` requests** (3 aborted) and dropped drag FPS to 40.2. Window-range commits are now throttled (120 ms leading+trailing) and page prefetch reduced from 2 to 1: requests dropped to **60 (0 aborted, −75%)**, drag FPS rose to **55.5**, and API payload traffic during drag dropped from **28.4 MB to 11.1 MB**.
  2. Clicking a grid card's favorite star sent `save-metadata` but **did not flip `aria-pressed` on the card** (succeeded in only 2/8 baseline checks): grid cards read `getItemAt` from window query cache, while `favoriteOverrides` was only applied to `displayModels`. Now `favoriteMutation` patches the window list cache optimistically (with rollback on error): star updates in **median 9 ms (4/4 checks)** with **zero list refetches**.
  3. Cold `name:asc` / `name:desc` natural sort at 20k took **~244–246 ms** inside `ModelCache._sort_data` (`natsorted` regex-tokenized 40k strings on every sort-cache miss, and `SORT_CACHE_SIZE = 4` evicts quickly). Natural keys are now memoized by string pair using `natsort`'s own `natsort_keygen` (exact same key tuples as `natsorted`, so order is identical by construction): cold `name` sort dropped to **~27.5 ms (−89%)**, and overall cold single-request sort P95 dropped from **248 ms to 40 ms**.
  4. Filtered/grouped page requests repeated the whole O(N) group+dedup+filter pipeline **per page** on one asyncio event loop: an 8-page window burst (or page turn burst) with `group_by_model` + filters blocked the loop for **~203 ms wall time**. Added a short-lived pre-pagination filtered-list cache (4-entry LRU, **3 s TTL**, keyed by cache data revision + filter signature, disabled for `hash_filters`) with in-flight task coalescing (`asyncio.shield`): 8×60 filtered burst wall P50 dropped from **202.7 ms to 2.55 ms** (per-request P50 **122.8 ms → 1.32 ms**), and warm Classic-style page turns in the same filter window dropped from **27.8 ms to 1.53 ms** per page. Benefits both Classic infinite scroll and New window bursts.

## 2. Methodology and Sandbox

### Dataset and backend

Everything ran against a standalone sandbox server, never touching real settings or model folders:

- `standalone.py` launched via `scripts/e2e/start_server.py --port 18567 --settings-path /tmp/lm-perf-sandbox/settings` (conda `comfy` Python 3.11). Sandbox server was stopped cleanly after profiling.
- `folder_paths.loras` = `/tmp/lm-perf-sandbox/models/loras` containing **20,000** valid tiny `.safetensors` files (one dummy 2×2 tensor; 103 bytes each) in 24 nested leaf folders (`group_00..07/sub_00..02`) and matching LoRA Manager `.metadata.json` sidecars:
  - Mixed `base_model` (SDXL 32%, Flux.1 D 26%, Pony 16%, Illustrious 12%, SD 1.5 14%), 6 tags per model from a 32-tag pool, ~9% favorites, varied `usage_count` and dates, CivitAI NSFW levels mixed for mature blur, unique deterministic `sha256` (`hash_status: completed`), and 800 distinct local JPEG previews (varied aspect ratios ~832×1216 etc.) served via `/api/lm/previews`.
- `recipes_path` = `/tmp/lm-perf-sandbox/recipes` with **20,000** `.recipe.json` files pointing at the local JPEGs. Recipe FTS index built over all 20,000 recipes.
- Initial full sidecar scan of 20,000 models took **42.8 s** cold; after restart, persisted snapshot hydration of 20,000 models took **~0.5 s** (plus ~0.1 s incremental reconciliation).

### Hardware and browser

- Host: Linux, 16 CPU cores, 31 GB RAM, NVMe ext4. Backend caches warmed before measured trials (sort LRU warmed for default `name:asc`).
- Browser: `/usr/bin/google-chrome` headless via `playwright-core` (Node), viewport **1600×1000**, DPR 1, fresh incognito `BrowserContext` per scenario run (clean HTTP cache/localStorage), flags disabling background timer throttling. Classic opened at `/loras?ui=legacy`, New at `/loras?ui=next`. Onboarding modal disabled in sandbox settings (`onboarding_completed: true`, `language: en`).
- A/B ordering alternated by trial (`Classic→New`, then `New→Classic`) to avoid thermal/order bias. Reported values are **medians across trials** (3 trials for S1/S2/S3/S5/S10; 2 for S6/S7/S8/S4/R2; CPU 4× pass 2 trials).
- Frame timing measured with an in-page `requestAnimationFrame` delta recorder plus `PerformanceObserver('longtask')`; network requests/bytes/TTFB via CDP `Network.*`; JS heap/DOM counters via CDP `Performance.getMetrics`, `Memory.getDOMCounters`, and `HeapProfiler.collectGarbage` (for retained-heap numbers).
- One non-list caveat: the branch was concurrently receiving header/brand menu commits (`d1d9a3d5`, `fee67f3b`, `a7c099b2`) during the post-fix run. Those touch header dropdown markup/CSS only, not library list/scroll/sort/favorite/masonry logic, and our post-fix metrics confirm the library fixes were active.

### Limitations

- Model weight files are tiny stubs — models list/sort/filter performance reflects real 20k sidecar metadata (which is what `/list` uses after index load), not hashing or disk I/O of multi-GB safetensors.
- Synthetic items have no `civitai.images` galleries/descriptions (Examples tab count is 0); card metadata, tags, folders, base models and NSFW blur are populated realistically.
- Loopback HTTP has ~0 ms network RTT. On LAN/VPN/remote connections (e.g. 20–80 ms RTT), multi-request fanout and total request bytes matter more than localhost numbers suggest.

## 3. Classic vs New Comparison (at baseline `485d1aa3`)

### 3.1 Cold first load (fresh browser context, warm backend, 20,000 LoRAs)

| Metric | Classic | New (baseline) | Notes |
| --- | ---: | ---: | --- |
| Time to first rendered model cards | 288 ms | **250 ms** | Median of 3 trials each |
| First Contentful Paint (FCP) | **76 ms** | 168 ms | Classic paints static HTML shell before JS mounts |
| Largest Contentful Paint (LCP) | 364 ms | **288 ms** | New first cards paint larger meaningful content sooner |
| Main-thread task time during load + settle | 227 ms | 226 ms | CDP `TaskDuration` delta |
| Long tasks during load | 0 | 1 | |
| `/list` calls on load | 1 (page_size=100, page 1) | 3 window pages of 60 (pages 1–3) + 1 `updates-count` | New window fanout |
| Total API requests on load (to settle) | 68 | **48** | Classic fires many non-list startup endpoints |
| JS transferred on load | 2,575 KB | **1,114 KB** | −57% encoded bytes |
| Total bytes transferred on load | 6.68 MB | **3.81 MB** | Includes previews |
| DOM card count after settle | 40 | 40 | Both virtualize card DOM |
| Total DOM elements (`*`) | 4,194 | **1,943** | Classic pre-renders large static modal/settings DOM |
| JS heap after forced GC | **4.5 MB** | 9.43 MB | Vue + Pinia + TanStack Query runtime overhead |

### 3.2 Scrolling and jumping

| Scenario | Classic | New (baseline) | New (after `400c5c49`) |
| --- | --- | --- | --- |
| Continuous scroll 2400 px/s (FPS) | 30.2 (2nd leg 30.4) | **60.0** (2nd leg 60.1) | **60.0** (2nd leg 60.1) |
| Continuous scroll P95 frame time | 50 ms | **16.7 ms** | **16.7 ms** |
| Continuous scroll % frames > 33.4 ms | 18.0% | **0%** | **0%** |
| Continuous scroll @ 4× CPU throttle (FPS / P95) | 30.0 FPS / 50 ms | **58.9 FPS / 16.8 ms** | Not re-run (unchanged virtual grid) |
| List requests during 12 s continuous scroll | 4 (page_size 100) | 7 (page_size 60) | 7 |
| Post-GC heap after 12 s scroll | 4.79 MB | 12.25 MB | 12.32 MB |
| Fast scrollbar drag 0→85% in 2 s: `/list` requests fired | 108 (sequential catch-up) | 239 (3 client-aborted) | **60 (0 aborted)** |
| Fast drag: API payload traffic | 16.9 MB | 28.4 MB | **11.1 MB** |
| Fast drag: FPS during 2 s drag | 57.5 (but viewport blank) | 40.2 (P95 50 ms) | **55.5 (P95 33.3 ms)** |
| Fast drag: cards in DOM / visible at end | **0 / 0 (blank grid)** | 70 / 15 | 70 / 15 |
| Fast drag: time until visible card images ready | **> 12,000 ms (timeout)** | **0 ms** | **0 ms** |
| Instant jump to 50% / 90% / 100% / 5%: DOM+images ready | **15,000 ms timeout on all 4 (0 cards)** | 114 / 108 / 50 / 60 ms | **113 / 105 / 50 / 113 ms** (final build) |
| Instant jump: `/list` requests per jump | 0–1 (fails to load target page) | 4–6 | **3–4** |

**Why Classic blanks on scrollbar jumps (code root cause):** `static/js/utils/infiniteScroll.js` constructs Classic `VirtualScroller` with `enableDataWindowing: false`. Classic `getVisibleRange()` computes global item indices (`firstRow * columnsCount`, e.g. ~10,000 at 50%), but `this.items` only contains the sequentially fetched prefix, and `shouldLoadMore` only triggers page loading near the bottom of already-loaded items (`scrollThreshold` ~2 rows from loaded bottom). During a 2 s smooth drag, Classic starts fetching pages 2, 3, 4… in order (108 list requests observed) but never reaches page ~170 (85% of 20k), leaving `domCards = 0`. Even an instant jump to 5% (item ~1,000) leaves 0 cards because loading is only triggered near the bottom of the loaded window. New's windowed random-access `useQueries` fetches only the target pages and renders them in ~50–115 ms — its single biggest architectural advantage over Classic.

### 3.3 Search, sort, favorite and detail interactions

| Scenario | Classic | New (baseline) | New (after `400c5c49`) |
| --- | --- | --- | --- |
| Typing `'StylePack'` (90 ms/char): FPS during typing | 60 FPS (P95 16.8 ms) | 60 FPS (P95 16.7 ms) | 60 FPS (P95 16.8 ms) |
| Typing: last search list response after last keystroke | **249 ms** (1 `/list` req, TTFB P50 ~35 ms) | 272 ms (3 `/list` reqs, TTFB P50 ~59 ms) | **243 ms** (3 `/list` reqs, TTFB P50 ~39 ms) |
| Sort switch (`date:desc` / `size:desc` warm): time to last list response | 10–19 ms (1 req) | 83–105 ms (3 reqs) | 93–95 ms (3 reqs) |
| Sort switch (`name:desc`): cold vs warm | One trial 249 ms TTFB (cold natsort); warm ~5–18 ms | TTFB ~2.4 ms (warm sort LRU); total ~105–110 ms | TTFB ~2.5 ms; total ~113 ms |
| Single-card favorite: card star visual update (`data-favorite` / `aria-pressed`) | 712–1,493 ms | **Broken on grid cards** (flipped in 2/8 checks; other cases timed out at 6 s) | **Median 9 ms (4/4 flipped)** |
| Favorite: save-metadata API calls / list refetches after toggle | 1 / 0 | 1 / 0 | 1 / **0** |
| Model Detail open (click card → detail visible) | 82 ms | **68.5 ms** | **67.5 ms** |
| Model Detail Next step P50 (10 steps each run) | 162 ms (max 300 ms) | **80 ms** (max 105 ms) | **79.5 ms** (max 111 ms) |

Notes on interpreting these rows:

- New's ~95–115 ms sort-switch completion (vs Classic's ~10–20 ms warm handler) comes from menu selection → router URL replace → `useQueries` key replacement → rendering ~65 cards. Absolute latency is still below ~120 ms perception threshold, but each sort/search change issues **3 `/list` requests** (`gridWindowRange` reset `{start:0, end:120}` + 1 page prefetch = 3 pages). Backend filter coalescing (`400c5c49`) now runs the O(N) filter pass once for those sibling pages.
- New Detail Next was verified manually on the production bundle to advance **60 consecutive steps (61 distinct models)** across page boundaries with **zero `disabled` stops** (`globalIndexByPath` + `fetchItemAt` from `485d1aa3`, plus cache-page index inclusion in `400c5c49`).

### 3.4 Recipes Masonry (20,000 recipes, 6 s scroll at 2,800 px/s)

Both UIs tested in their respective masonry modes (Classic backend setting `recipes_layout: 'masonry'`; New `lm-recipes-layout` localStorage key).

| Metric | Classic `MasonryScroller` | New virtual masonry (after `485d1aa3`) |
| --- | --- | --- |
| Mean FPS / P95 frame time | 30.3–30.9 FPS / 50 ms | **60.0 FPS** (post-fix re-run 59.4) / **16.7 ms** |
| Overlap pairs among rendered cards | 0 | **0** |
| DOM cards at end of 6 s scroll | 45 (at that point ~2 pages loaded) | **50** (virtual slice, bounded) |
| List page requests during 6 s scroll | 2 | 4 |

In a separate production-bundle scroll verification, New masonry loaded pages **1 through 15** (900 recipes) sequentially with spacer growing 4.6k → 62.7k px while DOM cards stayed bounded at **40–70** and **0** overlap pairs at every sampled position. Classic's `MasonryScroller` is non-virtualized DOM (cumulative shortest-column layout); at short test scrolls it only had ~200 items loaded, so DOM counts looked similar here. New's bounded DOM advantage grows with deeper loaded history. (Side parity note: New's masonry default currently reads only `localStorage` `lm-recipes-layout` and does not seed from backend `recipes_layout` — worth fixing separately.)

### 3.5 Memory soak (deterministic workload, post-GC before vs after)

Workload per round: 10 deep scroll jumps + 8 search apply/clear cycles (`Character`/`StylePack`/`cyberpunk`/empty via native `input` events) + clear and return to top. One warmup round, `HeapProfiler.collectGarbage` snapshot, one measured round, forced-GC snapshot.

| Metric | Classic | New (before `400c5c49`) | New (after `400c5c49`) |
| --- | --- | --- | --- |
| Post-GC heap before / after | 4.66 → 4.67 MB | 12.50 → 12.66 MB | 12.49 → 12.66 MB |
| Retained heap delta | **+0.01 MB** | **+0.16 MB** | **+0.17 MB** |
| Retained DOM nodes delta (`Memory.getDOMCounters`) | **0** | **0** | **0** |
| Retained JS event listeners delta | **0** | **0** | **0** |

Neither UI leaks DOM nodes or listeners under this workload; New's higher baseline heap (~12.5 MB vs ~4.7 MB) is steady runtime + TanStack cache state rather than runaway growth.

## 4. Backend `/list` Micro-Benchmarks (localhost, 20k cache, `400c5c49` before vs after)

| Probe | Before | After (`400c5c49`) | Interpretation |
| --- | --- | --- | --- |
| Warm unfiltered `/list` seq, page_size=60 | P50 1.83 ms / P95 2.0 ms | P50 1.99 ms / P95 2.52 ms | ~+0.16 ms key-building overhead, negligible |
| Warm unfiltered 8×60 concurrent | Req P50 7.53 ms; batch wall P50 12.86 ms | Req P50 7.93 ms; batch wall P50 14.04 ms | Within noise |
| Cold `name:asc` sort-cache miss (cycling 8 sort keys vs LRU size 4) | Median **244.2 ms** | Median **27.54 ms** | **−89%** (memoized natural keys) |
| Cold `name:desc` sort-cache miss | Median **245.9 ms** | Median **27.69 ms** | **−89%** |
| Cold sort single request (mixed keys, LRU miss) | P95 248.2 ms, max 248.7 ms | P95 39.94 ms, max 49.44 ms | Tail collapsed |
| Filtered + `group_by_model` + tag filter (943 matches), Classic-like 1×100 | Req P50 27.82 ms | Req P50 **1.53 ms** | Repeat page turns within 3 s TTL slice cached filtered list instead of re-filtering 20k |
| Same filters, New-like 8×60 concurrent burst | Req P50 122.81 ms; **wall P50 202.72 ms** (wall P95 207.7 ms) | Req P50 **1.32 ms**; **wall P50 2.55 ms** (wall P95 13.19 ms) | 8 O(N) filter+group passes coalesced into 1 + 7 slices |

Caveat on filtered numbers: P50 figures reflect the **cache-hit pages** of the 3 s window (after the first page's ~25–30 ms uncached filter pass). Uncached first-page filter cost is unchanged (~25–30 ms); the fix removes the *repetition* of that cost across sibling window pages and rapid page turns. This also reduces event-loop stalls that previously delayed preview/image responses and WebSockets.

## 5. Remaining Bottlenecks and Recommendations (Prioritized)

### P1

1. **Collapse New's window-page HTTP fanout into one HTTP call per window change.**
   New still issues 3–4 `/list` requests per sort/search/initial window and ~4 per deep jump (vs Classic's 1). Localhost hides RTT cost, but remote browsers pay parallel request overhead and receive ~3–4 × 60 KB JSON bodies (~180–240 KB raw). Options:
   - Add a batched window endpoint (e.g. `pages=1,2,3` or `window_start`/`window_count` aligned to TanStack page keys) that computes the filtered list once and returns an array of page slices in one response, cached under one query entry and sliced client-side for `getItemAt`/`fetchItemAt`.
   - Or reduce reset `gridWindowRange` to `{start:0, end:60}` (1 page + 1 prefetch = 2 pages) now that throttle skips intermediate windows during drag.
2. **Audit New's entry bundle growth and README budget drift.**
   Entry JS is currently ~1,141 KB minified (**~317.5 KB gzip**) plus lazy `ModelDetailSheet` chunk ~278 KB (**71.3 KB gzip**) and entry CSS ~171 KB (**33.6 KB gzip**). `docs/webui-rewrite/README.md` (line 78) still cites `entry JS gzip 143.8 KB, CSS 16.4 KB` from an earlier slice. FCP is 172 ms vs Classic's 76 ms because New waits for Vue mount. Suggested next steps:
   - Split rarely-opened modals (Settings, DownloadWizard, RecipeImportWizard, Support, Doctor) and heavy detail-only modules out of entry; review `useDownloadController.ts` being both statically and dynamically imported (build warning: ineffective dynamic import).
   - Put a lightweight static loading skeleton in the SPA shell HTML so first paint/FCP does not wait for the full entry bundle.
   - Update the README bundle-size row to current measured values or restore a budget check.
3. **Reduce deep-reactive wrapping and retention of window page items (lower JS heap).**
   New's post-GC heap is ~9.4 MB initial / ~12.3 MB after scroll vs Classic ~4.5 MB / ~4.8 MB. TanStack query `gcTime: 30_000` retains pages that leave the active window, and Vue deep-reactive proxies wrap nested item dicts when traversed. Consider marking raw API page payloads non-reactive (`markRaw` on item arrays or shallow storage) and tuning `gcTime`/`staleTime` for window pages so rapid scrubbing does not keep dozens of inactive pages alive.

### P2

4. **Fix Classic deep scrollbar jumps if Classic remains a supported fallback.**
   Classic's `enableDataWindowing: false` behavior leaves 0 cards on deep instant jumps and leaves the viewport blank during fast drags. If Classic must stay functional at 20k, enable a bounded random-access window in Classic `VirtualScroller` (reuse `fetchDataWindow` around `estimatedIndex` on jump rather than sequential-only `loadMoreItems`). Also consider virtualizing Classic `MasonryScroller` DOM for large loaded histories.
5. **Extend filtered-list reuse safely beyond 3 s TTL and precompute filter keys.**
   The 3 s TTL was chosen conservatively for DB-backed filters (`hash_filters` bypasses cache entirely). With strict `cache_revision` invalidation and excluding DB-dependent filters, the TTL for common tag/folder/base-model filters could be raised (e.g. 10–15 s) so slower page turns also skip repeated O(N) passes. `ModelFilterSet` tag filtering lowercases tag strings per item per request (~millions of string ops per burst); caching a per-item `Set` of lowercased tags (similar to `auto_tags_map` precompute) could cut cold filter passes from ~25 ms toward ~5–10 ms. `SORT_CACHE_SIZE` (currently 4) can be raised to 8 cheaply (~160 KB pointers per 20k list).
6. **Small parity gaps noticed during sandbox setup:**
   - New recipe masonry layout default ignores backend `recipes_layout` setting (reads only localStorage `lm-recipes-layout`).
   - Narrower filter/sort resets (`gridWindowRange = {start:0, end:120}`) intentionally jump window start to 0; verify scroll position reset timing under throttled `gridWindowRange` (we cancel pending throttle on `narrowKey` change, which preserves immediate page-1 reset).

## 6. Verification Performed

- Backend: full repository `pytest` run on our backend changes — **5,462 passed, 9 skipped, 19 deselected, 0 failed**. Includes new tests in `tests/services/test_filtered_result_cache.py` (exact `natsorted` order fuzz equivalence, memo staleness safety, single filter pass across 8 concurrent pages, cache invalidation on parameter/revision change, `asyncio.shield` cancellation isolation). Existing `tests/performance/test_model_list_perf.py` (200k synthetic items) also passed.
- WebUI at `400c5c49`: `npm run typecheck` clean; `npm test` **166 files / 1,380 tests passed**. New tests: `windowRangeThrottle.test.ts` (leading/trailing coalescing and cancel) and regression test in `LibraryViewWindowPerf.test.ts` asserting card `aria-pressed` flips optimistically via list cache with zero extra list fetches.
- Production bundle: built and verified in a clean detached git worktree via `scripts/check_webui_build.mjs --verify` (`static/webui` matched clean build, 34 files) and committed in `400c5c49` (so the commit is consistent and does not mix concurrent uncommitted header edits).
- Real-browser checks on production bundle (`?ui=next` on port 18567): 60 consecutive Detail Next steps across window/page boundaries with 0 disabled stops; recipes masonry virtual DOM 40–70 cards over 15 pages with 0 overlaps; after-profile favorite toggle flipped `aria-pressed` in all 4 measured checks (median 9 ms). Screenshots verified visually (Detail sheet and Masonry layout clean).

## 7. Raw Artifacts and Reproduction Scripts (local `/tmp`, not committed)

Raw metrics JSON, backend probe JSONs, logs and screenshots are under `/tmp/lm-perf-results/`:

- Browser profiles: `profile_baseline.json` (S1–S4, S8, S9 partial, R1/R2 on `485d1aa3`), `profile_baseline_fixed.json` (fixed measurement harness for S5/S6/S7/S10/S9 on untouched `485d1aa3`), `profile_after.json` (post-fix runs on `400c5c49`), `s4_new_after.json`, `comparison_summary.json`.
- Backend probes: `backend_probe_baseline.json`, `backend_probe_after.json`, `backend_probe2_baseline.json`, `backend_probe2_after.json`.
- Soak: `soak_before.json`, `soak_after.json`.
- Screenshots: `final_new_detail.png`, `final_new_masonry.png`.

Scripts live in `/tmp/lm-perf-tools/` (`generate_dataset.py`, `run_browser_profile.mjs`, `backend_probe.py`, `backend_probe2.py`, `soak_compare.mjs`). Both were isolated to `/tmp` and the sandbox standalone server on port 18567 has been stopped.

---

## 8. Round 2 Follow-Up Optimizations (`d6f255c6`)

Round 2 implemented the P1 bundle-splitting and heap-overhead items plus lower-priority fanout, tag-filter and parity items from Section 5. Section 3 tables above remain the Round-1 baseline record (`485d1aa3` vs `400c5c49`); this section compares New across `485d1aa3` (baseline), `400c5c49` (Round 1) and `d6f255c6` (Round 2).

### What changed in `d6f255c6`

- Lazy-loaded non-critical modals via `defineAsyncComponent` (removing their static imports): `AppSettingsDialog`, `DoctorPanelDialog`, `SupportDialog`, `ExtensionDialog`, `AgentEnrichSetupDialog`, `MetadataFetchSummaryModal` in `App.vue`, `FilterInspector` in `LibraryView.vue`, `BulkTagsDialog` and `MoveModelDialog` in `LibraryView.vue`, and `DeleteFolderDialog` in `FolderRail.vue`. Dialogs that previously stayed mounted while closed use a new `useEverTrue` helper so they are not even mounted (or fetched) until first open, then stay mounted for normal close transitions. `StatsView` is now a lazy route component (`() => import(...)`), removing all four statistics panels from entry.
- Fixed the `INEFFECTIVE_DYNAMIC_IMPORT` build warning by importing `runBatchDownloadJobs` statically in `stores/tasks.ts`.
- Reduced window fanout and render size: row overscan lowered 5 → 3 rows and `gridWindowRange` initial/reset size lowered to 60 items (`prefetch = 1` from Round 1), bringing initial and sort/search window fetches down from 3 list pages to 2.
- Reduced deep reactive proxy cost: `markRaw(data.items)` in `useLibraryData` query `select` so window pages don't deep-proxy 60 nested item dicts per page.
- New recipe layout parity: when no localStorage preference exists and the user has not manually picked a layout, `recipeLayout` follows backend `recipes_layout` (previously always defaulted to `'grid'`). Verified end-to-end with backend `recipes_layout: 'masonry'` and clean localStorage (`recipes-masonry-grid` rendered), then restored to `'grid'`.
- Backend precomputed lowercase tag sets: `ModelCache.lower_tags_map` side table with signature-based staleness checks and a `get_lower_tags_for_item` lookup wired through `FilterCriteria.lower_tags_getter` into `ModelFilterSet`'s tag branch (fuzz-verified identical output against the original set-comprehension logic over 400 randomized cases including `__no_tags__`, whitespace and empty tags). Avoids re-lowering ~120k tag strings per cold tag filter pass.
- Also removed redundant inline `t(key, {}, fallback)` arguments in `AppHeader.vue` whose values already exist in `locales/en.json` (`'Menu'`, `'LoRA Manager'`). This fixes a pre-existing `i18nGuardrails` ratchet failure on HEAD (`665` inline fallbacks vs budget `663` from prior branch commits) without changing runtime strings.

### Bundle size impact

| Chunk | Before (`400c5c49`) | After (`d6f255c6`) | Note |
| --- | --- | --- | --- |
| Entry JS (`index-*.js`) | 1,141.6 KB raw / 317.5 KB gzip | **773.4 KB raw / 234.9 KB gzip** | **−32.2% raw, −26.0% gzip** |
| `AppSettingsDialog` lazy chunk | in entry | 172.5 KB (35.9 KB gzip) | Fetched only on first Settings open |
| `StatsView` lazy chunk | in entry | 73.4 KB (19.0 KB gzip) + CSS | Fetched only on `/statistics` visit |
| `FilterInspector` lazy chunk | in entry | 28.4 KB (7.9 KB gzip) | Fetched only when filter panel opens |
| Other dialogs (`DeleteFolder`, `Support`, `Doctor`, `Move`, `BulkTags`, etc.) | in entry | 9–20 KB each (3–6 KB gzip) | Fetched on first use |
| Initial JS actually downloaded on cold `/loras` (browser network log) | 1,115 KB | **755.6 KB (−32%)** | Real Chrome cold load |

### Browser measurements (`d6f255c6`, same 20k sandbox & protocol)

| Scenario (New UI) | Baseline `485d1aa3` | Round 1 `400c5c49` | Round 2 `d6f255c6` |
| --- | --- | --- | --- |
| First model cards / FCP / LCP | 250 / 168 / 288 ms | 252 / 172 / 300 ms | **222 / 148 / 280 ms** |
| Initial JS transferred / total bytes | 1,114 KB / 3.81 MB | 1,115 KB / 3.75 MB | **755.6 KB / 3.09 MB** |
| Total API requests to initial settle | 48 | 47 | **41** |
| Initial list window pages (page_size=60) | pages 1, 2, 3 (+ `updates-count`) | pages 1, 2, 3 (+ `updates-count`) | **pages 1, 2** (+ `updates-count`) |
| Initial DOM cards / DOM elements | 40 / ~1,943 | 40 / ~1,943 | **30 / 1,524** |
| Post-GC JS heap after initial load | 9.43 MB | 9.36 MB | **8.33 MB** (Classic ~4.5 MB) |
| Continuous scroll FPS / P95 frame | 60.0 / 16.7 ms | 60.0 / 16.7 ms | **60.0 / 16.7 ms** (unchanged) |
| Raw JS heap after 12 s scroll (pre-GC) | 28.2 MB | 27.5 MB | **17.7 MB (−37% vs baseline)** |
| Post-GC JS heap after 12 s scroll | 12.25 MB | 12.32 MB | **10.8 MB** |
| Fast drag `/list` requests / drag FPS / P95 frame | 239 / 40.2 FPS / 50.1 ms | 60 / 55.5 FPS / 33.3 ms | **55 / 58.5 FPS / 16.8 ms** |
| Search typing: last list response after last key | 273 ms (3 reqs) | 243 ms (3 reqs) | **219 ms (2 reqs)** — now faster than Classic's ~250–254 ms |
| Search list TTFB P50 | ~59 ms | ~39 ms | **~35.5 ms** (Classic ~40.6 ms same run) |
| Favorite star UI update | Broken on cards | 9 ms (4/4) | 16.5 ms median (4/4), 0 list refetches |
| Detail open / Next P50 | 68.5 / 80 ms | 67.5 / 79.5 ms | 67.5 / 80 ms (unchanged) |

Sort-switch note (timer corrected in Round 2): Section 3.3's ~105–113 ms figures for New started the clock **before clicking the sort trigger to open the dropdown menu** (Classic used `selectOption` directly). In Round 2 the timer starts right before clicking the sort menu item (menu already open): New cold sort options `name:desc` / `date:desc` / `size:desc` complete their list fetch in **~56–58 ms** with **2 `/list` requests** (TTFB ~2.3–3.7 ms) vs Classic `selectOption` **~13–31 ms** (1 request). Switching back to a recently viewed sort (`name:asc` back-switch within 15 s `staleTime`) is served from TanStack cache with **0 network requests** and instant completion. Remaining ~50 ms New overhead over Classic is Vue query-key/observer mounting and window render, well under 100 ms.

Backend uncached tag-filter CPU (pure `ModelFilterSet.apply` pass on 20,000 items, 3 s result cache bypassed via direct call): single-tag filter **13.29 ms → 7.21 ms (−46%)**, multi-tag OR filter **13.62 ms → 7.86 ms (−42%)** on warm precomputed lookup (side table populated once per cache generation).

Soak test on `d6f255c6`: New post-GC heap 11.03 → 11.22 MB (+0.19 MB retained), **0** retained DOM nodes and **0** retained listeners; Classic 4.71 → 4.71 MB (+0.00 MB).

### Verification and browser findings

- Real-browser verification on the production bundle caught a build-only boot error in an intermediate build that jsdom unit tests had not triggered: placing `useEverTrue(computed(() => agentStore...))` above `const agentStore = useAgentEnrichStore()` in `App.vue` caused a TDZ `ReferenceError` at boot (minified `Cannot access 'te' before initialization`). Fixed by declaring all `useEverTrue` flags after store declarations and verified via full rebuild + `check_webui_build.mjs --verify` + production boot check.
- Production E2E on `d6f255c6` with **0 page errors**: initial `/loras?ui=next` downloaded only 1 entry script and **zero** lazy modal/Stats chunks; clicking Settings fetched `AppSettingsDialog-*.js` and displayed the dialog; opening filter fetched `FilterInspector-*.js` and displayed `[data-testid="filter-inspector"]`; navigating to `/statistics` fetched `StatsView-*.js` and rendered Statistics (20,000 models shown).
- Test suites on final `d6f255c6`: backend full `pytest` **5,464 passed, 0 failed**; WebUI `npm run typecheck` clean and `npm test` **167 files / 1,386 tests passed** (i18n ratchet passing); root `npm run test:js` **286 files / 2,803 tests passed**; `check_webui_build.mjs --verify` clean (52 files). Raw JSON saved as `/tmp/lm-perf-results/profile_round2.json`, `soak_round2.json`, `round2_extra_checks.json`, `lower_tags_bench.json`; sandbox server on port 18567 stopped after profiling.

### Still open after Round 2

- Batched multi-page HTTP endpoint to collapse New's remaining 2 parallel `/list` window requests into 1 HTTP round-trip (only matters on higher-RTT networks; backend filter coalescing already removed duplicate CPU passes).
- Entry FCP still higher than Classic (148 ms vs 76 ms) because Classic paints static HTML shell before JS. Remaining entry is ~773 KB raw (234.9 KB gzip), still above Vite's 500 KB advisory (`LibraryView.vue` itself is ~215 KB rendered JS plus Vue Router/Reka/TanStack runtime). Static shell skeleton or further `LibraryView` child splitting could close FCP further.
- Classic deep-jump blank screen (`enableDataWindowing: false`) intentionally left unchanged: Classic `VirtualScroller` indexes `this.items` from global index 0 throughout `renderItems`, `removeItemByFilePath`, `updateSingleItem`, `getAdjacentItemByFilePath` and `BulkManager` loops, so partial-window offset indexing would be a broad risky rewrite of legacy code. New UI's random-access windowing already provides this capability.

---

## 9. Static Boot Skeleton Shell (First-Paint FCP)

Classic optimizations were frozen by product decision (Classic deep-jump blank screen left as a legacy-only limitation). For the remaining New first-paint gap (FCP 148 ms vs Classic 76 ms), we added a **static skeleton shell inside `<div id="app">`** in the SPA HTML renderer (`py/routes/webui_next.py`). No frontend source or `static/webui` bundle changes were needed.

### Implementation

- The server-rendered `<div id="app">` now contains a small static layout skeleton: 58 px header with brand text and search placeholder, 232 px folder rail (hidden below 900 px viewport), toolbar bars and a 20-card placeholder grid (5 columns at desktop, 4 below 1280 px, 3 below 900 px, 2 below 600 px).
- Styling uses theme tokens from the render-blocking head stylesheet (`var(--lm-ground, #090b0e)` etc. with matching dark/light hex fallbacks) so dark, light and preset themes match. All CSS selectors are scoped to `#lm-boot-skeleton`, and its `<style>` tag is placed **inside `#app`** so Vue's mount cleanup removes both skeleton markup and styles together.
- Zero external requests (no `<link>` or `src=` in skeleton markup), gentle compositor-only opacity pulse on the grid (disabled under `prefers-reduced-motion: reduce`), `aria-hidden="true"` on the decorative placeholder.
- **Why include literal `"LoRA Manager"` brand text:** a skeleton made purely of background `<div>` rectangles only triggers `first-paint` (~40 ms), **not** `first-contentful-paint` (FCP) — FCP requires text, non-background images, SVG or canvas. We observed that exact behavior on the first skeleton pass (FP 40 ms but FCP unchanged at ~152 ms). Adding the locale-invariant brand text `"LoRA Manager"` (no translated nav strings, avoiding an untranslated-language flash) triggers a genuine early FCP.

### Verification (production shell on port 18567 sandbox, Chrome)

- **Gated pre-JS proof:** holding the entry `index-*.js` request open via Playwright route until after screenshot, `performance.getEntriesByType('paint')` already recorded `first-contentful-paint` at **36–68 ms** while Vue had not mounted and entry JS had not even downloaded. `cardsBeforeMount: 0`, `skPresentBeforeMount: true`.
- **Clean mount handoff:** after releasing JS and Vue mounting, `document.getElementById('lm-boot-skeleton')` and `document.getElementById('lm-sk-style')` are both `null` (`skeletonNodeRemaining: false`, `skeletonStyleRemaining: false`), 30 real model cards rendered (18 at 800 px viewport), and zero `pageerror` events. Horizontal overflow: none (`scrollWidth === innerWidth` at both 1600 and 800 widths).
- **Unthrottled cold-load metrics (5 fresh browser contexts, median):**

| Metric | Before skeleton (`d6f255c6`, Round 2) | With skeleton shell | Classic (reference) |
| --- | ---: | ---: | ---: |
| FCP (`first-contentful-paint`) | 148 ms | **28 ms** (trials 24–32 ms) | ~76 ms |
| LCP | ~244–280 ms | **248 ms** | 364–400 ms |
| Time to real model cards (`firstCardMs`) | ~222 ms | **219 ms** (trials 214–232 ms) | 288–331 ms |

As expected, real data card time is unchanged (it still waits for entry JS + API); FCP now reflects the instant static shell paint (~28 ms) instead of waiting for JS mount (~148 ms).

- Tests: `tests/routes/test_webui_next.py` mount assertions updated to `'<div id="app">'` and new test `test_renderer_inlines_boot_skeleton_without_external_assets` added. Full backend `pytest` run: **5,468 passed, 9 skipped, 0 failed**. Raw verification JSON and dark/light/narrow screenshots saved as `/tmp/lm-perf-results/skeleton_verify.json` and `skeleton_dark.png` / `skeleton_light.png` / `skeleton_narrow.png`.

