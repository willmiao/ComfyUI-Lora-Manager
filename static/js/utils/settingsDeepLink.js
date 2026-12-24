/**
 * Pure helpers for `/loras?ui=legacy&open=settings` deep links, including optional
 * `settings_query` (text search) and `settings_target` (control id focus/scroll)
 * parameters. Kept separate from loras.js so they can be unit-tested without
 * initializing the full LoRA page.
 */

const TARGET_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,80}$/;
const ALLOWED_OPEN_TARGETS = new Set(['duplicates', 'settings', 'help', 'doctor', 'update']);

export function normalizeSettingsDeepLink({ openParam, settingsQuery, settingsTarget }) {
    const open = openParam ? String(openParam) : '';
    if (open && !ALLOWED_OPEN_TARGETS.has(open)) {
        return { valid: false, shouldOpenSettings: false, query: '', target: '' };
    }
    const query = settingsQuery ? String(settingsQuery).slice(0, 120) : '';
    const rawTarget = settingsTarget ? String(settingsTarget) : '';
    const target = TARGET_ID_PATTERN.test(rawTarget) ? rawTarget : '';
    const shouldOpenSettings = open === 'settings' || (!open && Boolean(query || target));
    return {
        valid: true,
        shouldOpenSettings,
        query,
        target,
    };
}

export function applySettingsDeepLinkControls({ query = '', target = '' } = {}, doc = document) {
    if (query) {
        const input = doc.getElementById('settingsSearchInput');
        if (input) {
            input.value = query;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            const clearBtn = doc.getElementById('settingsSearchClear');
            if (clearBtn) clearBtn.style.display = 'flex';
        }
    }
    if (target && TARGET_ID_PATTERN.test(target)) {
        const el = doc.getElementById(target);
        if (el) {
            if (typeof el.scrollIntoView === 'function') {
                el.scrollIntoView({ block: 'center', behavior: 'auto' });
            }
            if (typeof el.focus === 'function') {
                el.focus({ preventScroll: true });
            }
        }
    }
}

export function cleanSettingsDeepLinkParams(href) {
    const url = new URL(href);
    url.searchParams.delete('open');
    url.searchParams.delete('settings_query');
    url.searchParams.delete('settings_target');
    return `${url.pathname}${url.search}${url.hash}`;
}
