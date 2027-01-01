const UI_MODE_COOKIE = 'lm_ui_mode';
const UI_MODE_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

export function setUiModeCookie(mode) {
    if (mode !== 'next' && mode !== 'legacy') {
        throw new Error(`Invalid UI mode: ${mode}`);
    }
    document.cookie = `${UI_MODE_COOKIE}=${mode}; path=/; max-age=${UI_MODE_COOKIE_MAX_AGE}; samesite=lax`;
}

/**
 * Persist a shell preference and reload the current page. Shared by the brand
 * menu and the classic Settings switch so both entries stay in sync.
 */
export function switchUiMode(
    mode,
    { navigate = (url) => window.location.assign(url), currentHref = () => window.location.href } = {}
) {
    setUiModeCookie(mode);
    navigate(currentHref());
}

/**
 * Initialize the brand caret dropdown (New UI slide switch + Settings).
 * Classic pages are always the legacy shell, so the switch opts into the new
 * UI by writing the shared preference cookie and reloading the current page.
 */
export function initBrandMenu({
    root = document.getElementById('brandMenuRoot'),
    trigger = document.getElementById('brandMenuTrigger'),
    panel = document.getElementById('brandMenuPanel'),
    switchButton = document.getElementById('brandMenuUiSwitch'),
    settingsButton = document.getElementById('brandMenuSettings'),
    navigate = (url) => window.location.assign(url),
    currentHref = () => window.location.href,
    openSettings = () => window.settingsManager?.toggleSettings(),
    showError = () => {}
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
        switchButton.setAttribute('aria-checked', 'false');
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

    switchButton.addEventListener('click', (event) => {
        event.preventDefault();
        if (switching || switchButton.disabled) return;

        switching = true;
        switchButton.dataset.busy = '1';
        switchButton.setAttribute('aria-busy', 'true');
        switchButton.disabled = true;

        try {
            switchUiMode('next', { navigate, currentHref });
            // Successful navigation unloads the page; keep busy UI in place.
        } catch (error) {
            console.error('Failed to switch UI mode:', error);
            switching = false;
            delete switchButton.dataset.busy;
            switchButton.removeAttribute('aria-busy');
            switchButton.disabled = false;
            syncSwitch();
            showError(error?.message || String(error));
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
