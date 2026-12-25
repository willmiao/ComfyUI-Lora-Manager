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
 * Flip to `true` only if we explicitly want to restore the transitional links.
 */
export const SHOW_CLASSIC_MODULE_NAV = false
