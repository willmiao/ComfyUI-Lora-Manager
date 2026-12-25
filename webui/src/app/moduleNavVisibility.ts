/**
 * Merge scope decision A1 (see docs/webui-rewrite/design-principles.md §1.2):
 * this merge ships only the LoRA library page natively in the new UI.
 *
 * The other 7 top-bar modules (Recipes, Checkpoints, Embeddings, Other, Workflows,
 * Wildcards, Statistics) still open classic pages. While this flag is false their
 * transitional links are hidden from both desktop and mobile top-bar navigation
 * so new UI users are not sent to classic module pages. Direct URLs remain
 * reachable for intentional side-by-side comparison.
 *
 * Temporarily set to `true` on 2026-12-25 per user request to restore the
 * transitional classic module links for side-by-side browsing. Set back to
 * `false` for the strict A1 merge scope.
 */
export const SHOW_CLASSIC_MODULE_NAV = true
