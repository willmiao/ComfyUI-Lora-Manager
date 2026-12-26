import { state } from '../state/index.js';
import { resolveUiSwitchTarget } from '../utils/uiSwitchTarget.js';

export async function postWebuiUiMode(mode, fetchImpl = (...args) => fetch(...args)) {
    const response = await fetchImpl('/api/lm/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webui_ui_mode: mode })
    });
    let data = null;
    try {
        data = await response.json();
    } catch {
        // Non-JSON response body is handled by status check below.
    }
    if (!response.ok || !data || data.success === false) {
        throw new Error(data?.error || `HTTP ${response.status}`);
    }
    return data;
}

/**
 * Initialize the brand caret dropdown (New UI slide switch + Settings).
 * The switch persists via POST (which also syncs the HttpOnly lm_ui_next cookie)
 * and then loads the matching module page on the target UI so server shell and
 * stored setting never drift.
 */
export function initBrandMenu({
    root = document.getElementById('brandMenuRoot'),
    trigger = document.getElementById('brandMenuTrigger'),
    panel = document.getElementById('brandMenuPanel'),
    switchButton = document.getElementById('brandMenuUiSwitch'),
    settingsButton = document.getElementById('brandMenuSettings'),
    getSettings = () => state.global.settings,
    fetchImpl = (...args) => fetch(...args),
    navigate = (url) => window.location.assign(url),
    currentHref = () => window.location.href,
    openSettings = () => window.settingsManager?.toggleSettings(),
    showError = (message) => {
        import('../utils/uiHelpers.js')
            .then((mod) => mod.showToast(
                'toast.settings.settingSaveFailed',
                { message },
                'error'
            ))
            .catch(() => {});
    }
} = {}) {
    if (!root || !trigger || !panel || !switchButton) {
        return { setOpen() {}, syncSwitch() {} };
    }
    if (root.dataset.brandMenuBound === '1') {
        return { setOpen() {}, syncSwitch() {} };
    }
    root.dataset.brandMenuBound = '1';

    let switching = false;

    function syncSwitch() {
        const mode = getSettings()?.webui_ui_mode === 'next' ? 'next' : 'legacy';
        switchButton.setAttribute('aria-checked', mode === 'next' ? 'true' : 'false');
    }

    function menuItems() {
        return Array.from(panel.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]'))
            .filter((item) => !item.disabled);
    }

    function setOpen(open, { focusFirst = false } = {}) {
        panel.hidden = !open;
        root.classList.toggle('open', open);
        trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open && focusFirst) {
            menuItems()[0]?.focus();
        }
    }

    function isOpen() {
        return !panel.hidden;
    }

    trigger.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const nextOpen = !isOpen();
        setOpen(nextOpen, { focusFirst: nextOpen });
    });

    trigger.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setOpen(true, { focusFirst: true });
        }
    });

    switchButton.addEventListener('click', async (event) => {
        event.preventDefault();
        if (switching || switchButton.disabled) return;

        const targetMode = switchButton.getAttribute('aria-checked') === 'true' ? 'legacy' : 'next';
        switching = true;
        switchButton.dataset.busy = '1';
        switchButton.setAttribute('aria-busy', 'true');
        switchButton.disabled = true;

        try {
            await postWebuiUiMode(targetMode, fetchImpl);
            if (getSettings()) {
                getSettings().webui_ui_mode = targetMode;
            }
            syncSwitch();
            navigate(resolveUiSwitchTarget(currentHref(), targetMode));
            // Successful navigation unloads the page; keep busy UI in place.
        } catch (error) {
            console.error('Failed to switch UI mode:', error);
            switching = false;
            delete switchButton.dataset.busy;
            switchButton.removeAttribute('aria-busy');
            switchButton.disabled = false;
            syncSwitch();
            showError(error?.message || String(error));
            switchButton.focus();
        }
    });

    settingsButton?.addEventListener('click', (event) => {
        event.preventDefault();
        setOpen(false);
        openSettings();
    });

    panel.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            trigger.focus();
            return;
        }
        if (event.key === 'Tab') {
            setOpen(false);
            return;
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') {
            return;
        }
        const items = menuItems();
        if (!items.length) return;
        event.preventDefault();
        const current = items.indexOf(document.activeElement);
        let nextIndex = current;
        if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = items.length - 1;
        else if (event.key === 'ArrowDown') nextIndex = current < 0 ? 0 : (current + 1) % items.length;
        else if (event.key === 'ArrowUp') nextIndex = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
        items[nextIndex]?.focus();
    });

    document.addEventListener('click', (event) => {
        if (isOpen() && !root.contains(event.target)) {
            setOpen(false);
        }
    });

    syncSwitch();
    return { setOpen, syncSwitch };
}
