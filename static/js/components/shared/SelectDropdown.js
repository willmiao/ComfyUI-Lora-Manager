/**
 * SelectDropdown.js
 * Reusable custom dropdown built around an existing native <select>.
 *
 * The native <select> stays in the DOM as the source of truth (visually hidden)
 * so existing code that reads/writes `.value`, `.disabled` and listens for
 * `change` keeps working. The custom trigger and menu mirror the app's existing
 * dropdown look (base model picker, creator picker, sort dropdown): a compact
 * bordered trigger with a chevron and an overlay listbox whose selected option
 * carries an accent check.
 *
 * The menu is portalled to <body> and positioned with fixed coordinates so it
 * is not clipped by the modal's scroll container. Keyboard support mirrors a
 * native select: arrows, Home/End, Enter/Space, Escape and type-to-select.
 */

let nextMenuId = 0;
let openInstance = null;

const TYPEAHEAD_RESET_MS = 800;

function optionText(option) {
    return (option?.textContent || '').trim();
}

/**
 * Create a custom dropdown around a native <select>.
 * @param {HTMLSelectElement} select
 * @param {Object} [options]
 * @param {string} [options.emptyText='No options'] - Text shown when the select has no options.
 * @param {string} [options.ariaLabel] - Overrides the accessible name copied from the select.
 * @returns {{ element: HTMLElement, trigger: HTMLButtonElement, getValue: Function, setValue: Function, setDisabled: Function, refresh: Function, open: Function, close: Function, destroy: Function }|null}
 */
export function createSelectDropdown(select, options = {}) {
    if (!select || select.tagName !== 'SELECT' || !select.ownerDocument) {
        console.error('SelectDropdown: expected a <select> element');
        return null;
    }
    if (select._lmSelectDropdown) {
        return select._lmSelectDropdown;
    }

    const doc = select.ownerDocument;
    const emptyText = options.emptyText || 'No options';
    const menuId = `lm-select-menu-${++nextMenuId}`;

    const wrapper = doc.createElement('div');
    wrapper.className = 'lm-select';

    const trigger = doc.createElement('button');
    trigger.type = 'button';
    trigger.className = 'lm-select-trigger';
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', menuId);

    const value = doc.createElement('span');
    value.className = 'lm-select-value';
    const caret = doc.createElement('i');
    caret.className = 'fas fa-chevron-down lm-select-caret';
    caret.setAttribute('aria-hidden', 'true');
    trigger.append(value, caret);

    const menu = doc.createElement('div');
    menu.id = menuId;
    menu.className = 'lm-select-menu';
    menu.setAttribute('role', 'listbox');

    const selectLabel = options.ariaLabel
        || select.getAttribute('aria-label')
        || select.title;
    if (selectLabel) {
        trigger.setAttribute('aria-label', selectLabel);
        menu.setAttribute('aria-label', selectLabel);
    }

    select.classList.add('lm-select-native');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');

    const parent = select.parentNode;
    if (!parent) return null;
    parent.insertBefore(wrapper, select);
    wrapper.append(select, trigger);
    doc.body.appendChild(menu);

    let isOpen = false;
    let activeIndex = -1;
    let entries = [];
    let typeBuffer = '';
    let typeTimer = null;
    let destroyed = false;

    const optionList = () => Array.from(select.options);

    // ── Value / disabled mirroring ─────────────────────────────────────────

    function syncSelected() {
        if (destroyed) return;
        const selected = select.options[select.selectedIndex];
        const label = optionText(selected);
        value.textContent = label;
        value.title = label;
        trigger.classList.toggle('is-empty', !label);
        entries.forEach((entry, index) => {
            const isSelected = index === select.selectedIndex;
            entry.item.classList.toggle('is-selected', isSelected);
            entry.item.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        });
        if (isOpen && activeIndex < 0 && select.selectedIndex >= 0) {
            setActive(select.selectedIndex, { scroll: false });
        }
    }

    function syncDisabled() {
        if (destroyed) return;
        const disabled = Boolean(select.disabled);
        wrapper.classList.toggle('is-disabled', disabled);
        trigger.disabled = disabled;
        trigger.setAttribute('aria-disabled', disabled ? 'true' : 'false');
        if (disabled) close({ returnFocus: false });
    }

    function syncState() {
        syncSelected();
        syncDisabled();
    }

    // ── Menu rendering ────────────────────────────────────────────────────

    function setActive(index, { scroll = true } = {}) {
        const count = entries.length;
        activeIndex = count === 0 ? -1 : Math.max(0, Math.min(index, count - 1));
        entries.forEach((entry, entryIndex) => {
            const active = entryIndex === activeIndex;
            entry.item.classList.toggle('is-active', active);
            if (active) {
                trigger.setAttribute('aria-activedescendant', entry.item.id);
            }
        });
        if (activeIndex < 0) {
            trigger.removeAttribute('aria-activedescendant');
        }
        const activeEntry = entries[activeIndex];
        if (scroll && activeEntry && typeof activeEntry.item.scrollIntoView === 'function') {
            activeEntry.item.scrollIntoView({ block: 'nearest' });
        }
    }

    function buildMenu() {
        menu.textContent = '';
        entries = [];
        const options_ = optionList();

        if (options_.length === 0) {
            const empty = doc.createElement('div');
            empty.className = 'lm-select-empty';
            empty.textContent = emptyText;
            menu.appendChild(empty);
            trigger.removeAttribute('aria-activedescendant');
            activeIndex = -1;
            return;
        }

        let flatIndex = 0;
        for (const child of Array.from(select.children)) {
            if (child.tagName === 'OPTGROUP') {
                const header = doc.createElement('div');
                header.className = 'lm-select-group-label';
                header.textContent = child.label || '';
                menu.appendChild(header);
                for (const option of Array.from(child.children)) {
                    if (option.tagName === 'OPTION') appendOption(option, flatIndex++);
                }
            } else if (child.tagName === 'OPTION') {
                appendOption(child, flatIndex++);
            }
        }
        syncSelected();
    }

    function appendOption(option, index) {
        const item = doc.createElement('div');
        item.className = 'lm-select-option';
        item.id = `${menu.id}-option-${index}`;
        item.setAttribute('role', 'option');
        item.dataset.index = String(index);
        item.title = optionText(option);
        if (option.disabled) {
            item.classList.add('is-disabled');
            item.setAttribute('aria-disabled', 'true');
        }

        const label = doc.createElement('span');
        label.className = 'lm-select-option-label';
        label.textContent = optionText(option);

        const check = doc.createElement('i');
        check.className = 'fas fa-check lm-select-check';
        check.setAttribute('aria-hidden', 'true');

        item.append(label, check);
        menu.appendChild(item);
        entries.push({ item, option });

        item.addEventListener('mousedown', (event) => {
            // Keep focus on the trigger so keyboard handling stays predictable.
            event.preventDefault();
        });
        item.addEventListener('mouseover', () => setActive(index, { scroll: false }));
        item.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            choose(index);
        });
    }

    function choose(index) {
        const entry = entries[index];
        if (!entry || entry.option.disabled) return;
        const changed = select.selectedIndex !== index;
        if (changed) {
            select.selectedIndex = index;
            syncSelected();
            select.dispatchEvent(new Event('input', { bubbles: true }));
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        close({ returnFocus: true });
    }

    // ── Positioning ───────────────────────────────────────────────────────

    function position() {
        if (!isOpen) return;
        const rect = trigger.getBoundingClientRect();
        const viewportWidth = doc.documentElement.clientWidth || window.innerWidth;
        const viewportHeight = window.innerHeight;
        const edge = 8;
        const gap = 4;
        const maxWidth = Math.max(160, Math.min(360, viewportWidth - edge * 2));
        const spaceBelow = viewportHeight - rect.bottom - gap - edge;
        const spaceAbove = rect.top - gap - edge;
        const placeAbove = spaceBelow < 160 && spaceAbove > spaceBelow;

        menu.style.maxWidth = `${maxWidth}px`;
        menu.style.minWidth = `${Math.min(rect.width, maxWidth)}px`;
        menu.style.maxHeight = `${Math.max(120, Math.min(300, placeAbove ? spaceAbove : spaceBelow))}px`;

        // Measure after applying the width constraints, then clamp on both axes.
        menu.style.left = '0px';
        menu.style.top = '0px';
        const menuRect = menu.getBoundingClientRect();
        let left = rect.left;
        if (left + menuRect.width > viewportWidth - edge) {
            left = Math.max(edge, viewportWidth - menuRect.width - edge);
        }
        let top = placeAbove ? rect.top - gap - menuRect.height : rect.bottom + gap;
        if (top < edge) top = edge;
        if (top + menuRect.height > viewportHeight - edge) {
            top = Math.max(edge, viewportHeight - menuRect.height - edge);
        }
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;
    }

    // ── Open / close ──────────────────────────────────────────────────────

    function onOutsidePointerDown(event) {
        if (!isOpen) return;
        if (wrapper.contains(event.target) || menu.contains(event.target)) return;
        close({ returnFocus: false });
    }

    function bindOpenListeners() {
        doc.addEventListener('pointerdown', onOutsidePointerDown, true);
        window.addEventListener('resize', position);
        window.addEventListener('scroll', position, true);
    }

    function unbindOpenListeners() {
        doc.removeEventListener('pointerdown', onOutsidePointerDown, true);
        window.removeEventListener('resize', position);
        window.removeEventListener('scroll', position, true);
    }

    function open({ direction = 0 } = {}) {
        if (destroyed || isOpen || select.disabled) return;
        if (openInstance && openInstance !== instance) {
            openInstance.close({ returnFocus: false });
        }
        openInstance = instance;
        isOpen = true;
        buildMenu();
        wrapper.classList.add('is-open');
        menu.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
        bindOpenListeners();

        const initialIndex = select.selectedIndex >= 0
            ? select.selectedIndex
            : (direction < 0 ? entries.length - 1 : 0);
        setActive(initialIndex, { scroll: false });
        position();
        const schedule = typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame
            : (callback) => setTimeout(callback, 0);
        schedule(() => {
            if (isOpen) {
                setActive(activeIndex, { scroll: true });
                position();
            }
        });
    }

    function close({ returnFocus = false } = {}) {
        if (!isOpen) return;
        isOpen = false;
        wrapper.classList.remove('is-open');
        menu.classList.remove('is-open');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.removeAttribute('aria-activedescendant');
        activeIndex = -1;
        entries.forEach((entry) => entry.item.classList.remove('is-active'));
        unbindOpenListeners();
        if (openInstance === instance) openInstance = null;
        if (returnFocus && !select.disabled) {
            trigger.focus({ preventScroll: true });
        }
    }

    function toggle() {
        if (isOpen) close({ returnFocus: true });
        else open();
    }

    // ── Keyboard / click ──────────────────────────────────────────────────

    function moveActive(delta) {
        if (entries.length === 0) return;
        if (activeIndex < 0) {
            setActive(delta > 0 ? 0 : entries.length - 1);
            return;
        }
        setActive(activeIndex + delta);
    }

    function typeToSelect(event) {
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
            return false;
        }
        clearTimeout(typeTimer);
        typeBuffer += event.key.toLowerCase();
        typeTimer = setTimeout(() => { typeBuffer = ''; }, TYPEAHEAD_RESET_MS);
        const match = entries.findIndex((entry) => (
            optionText(entry.option).toLowerCase().startsWith(typeBuffer)
        ));
        if (match >= 0) {
            if (!isOpen) open();
            setActive(match);
        }
        return true;
    }

    trigger.addEventListener('click', (event) => {
        event.stopPropagation();
        if (select.disabled) return;
        toggle();
    });

    trigger.addEventListener('keydown', (event) => {
        if (!isOpen) {
            switch (event.key) {
                case 'ArrowDown':
                case 'ArrowUp':
                    event.preventDefault();
                    open({ direction: event.key === 'ArrowUp' ? -1 : 1 });
                    return;
                case 'Escape':
                    return;
                default:
                    if (event.key === ' ' || event.key === 'Enter') return;
                    typeToSelect(event);
                    return;
            }
        }

        switch (event.key) {
            case 'ArrowDown':
                event.preventDefault();
                moveActive(1);
                break;
            case 'ArrowUp':
                event.preventDefault();
                moveActive(-1);
                break;
            case 'Home':
                event.preventDefault();
                setActive(0);
                break;
            case 'End':
                event.preventDefault();
                setActive(entries.length - 1);
                break;
            case 'Enter':
            case ' ':
                event.preventDefault();
                choose(activeIndex);
                break;
            case 'Escape':
                event.preventDefault();
                // Close the list first; the modal must stay open when the
                // dropdown itself is what the user is dismissing.
                event.stopPropagation();
                close({ returnFocus: true });
                break;
            case 'Tab':
                close({ returnFocus: false });
                break;
            default:
                typeToSelect(event);
        }
    });

    // ── External state sync ───────────────────────────────────────────────

    // The label and menu are re-read from the native select whenever it emits
    // `change`, the menu opens, or callers use the public setValue/setDisabled
    // helpers (the pattern used across the web UI).
    let observer = null;
    if (typeof MutationObserver !== 'undefined') {
        observer = new MutationObserver(() => {
            if (destroyed) return;
            syncState();
            if (isOpen) {
                buildMenu();
                setActive(select.selectedIndex >= 0 ? select.selectedIndex : 0, { scroll: false });
            }
        });
        observer.observe(select, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['value', 'label', 'selected', 'disabled'],
        });
    }

    const onChange = () => syncState();
    select.addEventListener('change', onChange);

    buildMenu();
    syncDisabled();

    const instance = {
        element: wrapper,
        trigger,
        menu,
        getValue: () => select.value,
        setValue: (next) => {
            select.value = next;
            syncState();
        },
        setDisabled: (next) => {
            select.disabled = Boolean(next);
            syncDisabled();
        },
        sync: syncState,
        refresh: () => {
            buildMenu();
            syncDisabled();
        },
        open,
        close,
        destroy,
    };

    function destroy() {
        if (destroyed) return;
        destroyed = true;
        close({ returnFocus: false });
        unbindOpenListeners();
        clearTimeout(typeTimer);
        observer?.disconnect();
        select.removeEventListener('change', onChange);
        select.classList.remove('lm-select-native');
        select.removeAttribute('aria-hidden');
        select.removeAttribute('tabindex');
        menu.remove();
        const originalParent = wrapper.parentNode;
        if (originalParent) {
            originalParent.insertBefore(select, wrapper);
            wrapper.remove();
        }
        delete select._lmSelectDropdown;
    }

    select._lmSelectDropdown = instance;
    return instance;
}
