import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock dependencies
vi.mock('../../../static/js/state/index.js', () => ({
    getCurrentPageState: vi.fn(() => ({
        filters: {},
    })),
    state: {
        currentPageType: 'loras',
        loadingManager: {
            showSimpleLoading: vi.fn(),
            hide: vi.fn(),
        },
    },
}));

vi.mock('../../../static/js/utils/uiHelpers.js', () => ({
    showToast: vi.fn(),
    updatePanelPositions: vi.fn(),
}));

vi.mock('../../../static/js/api/modelApiFactory.js', () => ({
    getModelApiClient: vi.fn(() => ({
        loadMoreWithVirtualScroll: vi.fn().mockResolvedValue(),
    })),
}));

vi.mock('../../../static/js/utils/storageHelpers.js', () => ({
    getStorageItem: vi.fn((key, defaultValue = null) => defaultValue),
    setStorageItem: vi.fn(),
    removeStorageItem: vi.fn(),
}));

vi.mock('../../../static/js/utils/i18nHelpers.js', () => ({
    translate: vi.fn((key, _params, fallback) => fallback || key),
}));

vi.mock('../../../static/js/managers/FilterPresetManager.js', () => ({
    FilterPresetManager: vi.fn().mockImplementation(() => ({
        renderPresets: vi.fn(),
        saveActivePreset: vi.fn(),
        restoreActivePreset: vi.fn(),
        updateAddButtonState: vi.fn(),
        hasEmptyWildcardResult: vi.fn(() => false),
    })),
    EMPTY_WILDCARD_MARKER: '__EMPTY_WILDCARD_RESULT__',
}));

import { FilterManager } from '../../../static/js/managers/FilterManager.js';
import { getStorageItem, setStorageItem } from '../../../static/js/utils/storageHelpers.js';

const ADVANCED_STORAGE_KEY = 'license_advanced_expanded';
const LICENSE_KEYS = [
    'noCredit',
    'allowSelling',
    'sellModel',
    'genServices',
    'merges',
    'mergeRelicense',
];

function buildLicenseDom() {
    const panel = document.createElement('div');
    panel.id = 'filterPanel';
    panel.classList.add('hidden');

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.id = 'licenseMoreToggle';
    toggle.setAttribute('aria-expanded', 'false');

    const count = document.createElement('span');
    count.id = 'licenseMoreCount';
    count.hidden = true;

    const advanced = document.createElement('div');
    advanced.id = 'licenseAdvancedTags';
    advanced.hidden = true;

    const basic = document.createElement('div');
    LICENSE_KEYS.forEach((key, index) => {
        const tag = document.createElement('div');
        tag.className = 'filter-tag license-tag';
        tag.dataset.license = key;
        (index < 2 ? basic : advanced).appendChild(tag);
    });

    panel.append(toggle, basic, count, advanced);
    document.body.appendChild(panel);

    // Header controls the manager attaches itself to; a real filter button
    // keeps the panel's outside-click handler from dereferencing a null.
    const filterButton = document.createElement('button');
    filterButton.id = 'filterButton';
    document.body.appendChild(filterButton);

    const activeFiltersCount = document.createElement('span');
    activeFiltersCount.id = 'activeFiltersCount';
    document.body.appendChild(activeFiltersCount);

    return { toggle, count, advanced };
}

function storageWith(overrides = {}) {
    getStorageItem.mockImplementation((key, defaultValue = null) => (
        Object.prototype.hasOwnProperty.call(overrides, key)
            ? overrides[key]
            : defaultValue
    ));
}

describe('FilterManager - advanced license filters', () => {
    let dom;
    let manager;

    beforeEach(() => {
        vi.clearAllMocks();
        storageWith();
        dom = buildLicenseDom();
    });

    it('starts collapsed when no expand state is stored', () => {
        manager = new FilterManager({ page: 'loras' });

        expect(dom.advanced.hidden).toBe(true);
        expect(dom.toggle.getAttribute('aria-expanded')).toBe('false');
        expect(dom.count.hidden).toBe(true);
    });

    it('restores an expanded group from browser storage', () => {
        storageWith({ [ADVANCED_STORAGE_KEY]: true });
        manager = new FilterManager({ page: 'loras' });

        expect(dom.advanced.hidden).toBe(false);
        expect(dom.toggle.getAttribute('aria-expanded')).toBe('true');
    });

    it('persists the expand/collapse choice on click', () => {
        manager = new FilterManager({ page: 'loras' });

        dom.toggle.click();
        expect(dom.advanced.hidden).toBe(false);
        expect(dom.toggle.getAttribute('aria-expanded')).toBe('true');
        expect(setStorageItem).toHaveBeenLastCalledWith(ADVANCED_STORAGE_KEY, true);

        dom.toggle.click();
        expect(dom.advanced.hidden).toBe(true);
        expect(dom.toggle.getAttribute('aria-expanded')).toBe('false');
        expect(setStorageItem).toHaveBeenLastCalledWith(ADVANCED_STORAGE_KEY, false);
    });

    it('auto-expands when restored filters carry advanced permissions', () => {
        storageWith({
            loras_filters: {
                license: { sellModel: 'include', noCredit: 'exclude' },
                baseModel: [],
                tags: {},
            },
        });
        manager = new FilterManager({ page: 'loras' });

        expect(dom.advanced.hidden).toBe(false);
        expect(dom.count.textContent).toBe('1');
        expect(dom.count.hidden).toBe(false);
        expect(dom.toggle.classList.contains('has-active')).toBe(true);
    });

    it('keeps the active count visible after a manual collapse', () => {
        manager = new FilterManager({ page: 'loras' });
        manager.filters.license = { sellModel: 'include', merges: 'exclude' };
        manager.updateLicenseAdvancedState();

        expect(dom.count.textContent).toBe('2');
        expect(dom.count.hidden).toBe(false);

        dom.toggle.click();
        expect(dom.advanced.hidden).toBe(false);

        dom.toggle.click();
        expect(dom.advanced.hidden).toBe(true);
        expect(dom.count.textContent).toBe('2');
        expect(dom.count.hidden).toBe(false);
    });

    it('counts only advanced keys, not the legacy permissions', () => {
        manager = new FilterManager({ page: 'loras' });
        manager.filters.license = { noCredit: 'include', allowSelling: 'exclude' };
        manager.updateLicenseAdvancedState();

        expect(dom.count.hidden).toBe(true);
        expect(dom.toggle.classList.contains('has-active')).toBe(false);
    });

    it('cycles an advanced tag through include, exclude and off', async () => {
        manager = new FilterManager({ page: 'loras' });
        const tag = dom.advanced.querySelector('[data-license="sellModel"]');
        vi.spyOn(manager, 'applyFilters').mockResolvedValue();

        tag.click();
        expect(manager.filters.license.sellModel).toBe('include');
        expect(tag.classList.contains('active')).toBe(true);
        expect(dom.count.textContent).toBe('1');

        tag.click();
        expect(manager.filters.license.sellModel).toBe('exclude');
        expect(tag.classList.contains('exclude')).toBe(true);

        tag.click();
        expect(manager.filters.license?.sellModel).toBeUndefined();
        expect(tag.classList.contains('active')).toBe(false);
        expect(dom.count.hidden).toBe(true);

        await Promise.resolve();
    });
});
