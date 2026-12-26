/**
 * Pure path mapper for switching between Classic and New UI while keeping the
 * current module page. Mirrored by webui/src/lib/uiSwitchTarget.ts for the SPA
 * (keep both test suites' vectors in sync when editing).
 */

const CONTROL_QUERY_PARAMS = new Set(['ui', 'open', 'clear_preview']);

// Longest suffix first so /loras/recipes matches before /loras and /recipes.
const PAGE_ROUTES = [
    { suffix: '/loras/recipes', next: '/recipes', legacy: '/loras/recipes' },
    { suffix: '/checkpoints', next: '/checkpoints', legacy: '/checkpoints' },
    { suffix: '/statistics', next: '/statistics', legacy: '/statistics' },
    { suffix: '/embeddings', next: '/embeddings', legacy: '/embeddings' },
    { suffix: '/workflows', next: '/workflows', legacy: '/workflows' },
    { suffix: '/wildcards', next: '/wildcards', legacy: '/wildcards' },
    { suffix: '/recipes', next: '/recipes', legacy: '/loras/recipes' },
    { suffix: '/other', next: '/other', legacy: '/other' },
    { suffix: '/loras', next: '/loras', legacy: '/loras' }
];

/**
 * Resolve the clean post-switch URL (path + query, same-origin relative) for
 * targetMode ('next' | 'legacy') from a current page href.
 *
 * - Preserves reverse-proxy / subpath prefix (e.g. /comfyui/loras -> /comfyui/checkpoints).
 * - Library pages drop query and hash so stale format-specific params (model, open)
 *   never cross shells; SPA seeds folder/sort from shared localStorage prefs.
 * - Statistics keeps shared query params (tab, days, type, ...) minus ui/open/clear_preview.
 * - Unknown paths fall back to /loras.
 *
 * @param {string} href Current full or relative URL
 * @param {'next' | 'legacy'} targetMode Destination UI mode
 * @returns {string} Path (+ preserved stats query) for window.location.assign
 */
export function resolveUiSwitchTarget(href, targetMode) {
    const url = new URL(href, 'http://localhost');
    const cleanPath = url.pathname.replace(/\/+$/, '') || '/';

    let prefix = '';
    let nextPath = '/loras';
    let legacyPath = '/loras';
    let isStats = false;

    for (const entry of PAGE_ROUTES) {
        if (cleanPath.endsWith(entry.suffix)) {
            prefix = cleanPath.slice(0, cleanPath.length - entry.suffix.length);
            nextPath = entry.next;
            legacyPath = entry.legacy;
            isStats = entry.suffix === '/statistics';
            break;
        }
    }

    const targetPath = targetMode === 'next' ? nextPath : legacyPath;
    let search = '';
    if (isStats) {
        const params = new URLSearchParams(url.search);
        for (const key of CONTROL_QUERY_PARAMS) params.delete(key);
        const qs = params.toString();
        search = qs ? `?${qs}` : '';
    }

    return `${prefix}${targetPath}${search}`;
}
