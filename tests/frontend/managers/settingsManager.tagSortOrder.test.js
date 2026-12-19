import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../static/js/managers/ModalManager.js', () => ({
    modalManager: {
        closeModal: vi.fn(),
    },
}));

vi.mock('../../../static/js/utils/uiHelpers.js', () => ({
    showToast: vi.fn(),
}));

vi.mock('../../../static/js/state/index.js', () => ({
    state: {
        global: {
            settings: {},
        },
    },
    createDefaultSettings: () => ({
        language: 'en',
        tag_sort_order: '',
    }),
}));

vi.mock('../../../static/js/api/modelApiFactory.js', () => ({
    resetAndReload: vi.fn(),
    getModelApiClient: () => ({}),
}));

vi.mock('../../../static/js/utils/constants.js', () => ({
    DOWNLOAD_PATH_TEMPLATES: {},
    DEFAULT_PATH_TEMPLATES: {},
    MAPPABLE_BASE_MODELS: [],
    PATH_TEMPLATE_PLACEHOLDERS: {},
    FILENAME_TEMPLATE_PLACEHOLDERS: [],
    DEFAULT_FILENAME_TEMPLATES: { lora: '', checkpoint: '', embedding: '' },
    DEFAULT_PRIORITY_TAG_CONFIG: {
        lora: 'character, style',
        checkpoint: 'base, guide',
        embedding: 'hint',
    },
    getMappableBaseModelsDynamic: () => [],
}));

vi.mock('../../../static/js/utils/i18nHelpers.js', () => ({
    translate: (_key, _params, fallback) => fallback ?? '',
}));

vi.mock('../../../static/js/i18n/index.js', () => ({
    i18n: {
        getCurrentLocale: () => 'en',
        setLanguage: vi.fn().mockResolvedValue(),
    },
}));

vi.mock('../../../static/js/components/shared/ModelCard.js', () => ({
    configureModelCardVideo: vi.fn(),
}));

import { SettingsManager } from '../../../static/js/managers/SettingsManager.js';
import { state } from '../../../static/js/state/index.js';

const createManager = () => Object.create(SettingsManager.prototype);

beforeEach(() => {
    document.body.innerHTML = '<textarea id="tagSortOrderInput"></textarea>';
    state.global.settings = { tag_sort_order: '' };
    vi.clearAllMocks();
});

describe('SettingsManager custom tag order', () => {
    it('loads the configured text into the settings input', () => {
        state.global.settings.tag_sort_order = 'excellent, good\nuntested';
        const manager = createManager();

        manager.loadTagSortOrderSettings();

        expect(document.getElementById('tagSortOrderInput').value).toBe(
            'excellent, good\nuntested'
        );
    });

    it('saves the ordered text when the input loses focus', async () => {
        const manager = createManager();
        manager.saveSetting = vi.fn().mockResolvedValue();
        const input = document.getElementById('tagSortOrderInput');
        input.value = 'excellent, good\nuntested';

        await manager.saveInputSetting('tagSortOrderInput', 'tag_sort_order');

        expect(manager.saveSetting).toHaveBeenCalledWith(
            'tag_sort_order',
            'excellent, good\nuntested'
        );
    });

    it('does not save an unchanged value', async () => {
        state.global.settings.tag_sort_order = 'excellent, good';
        const manager = createManager();
        manager.saveSetting = vi.fn().mockResolvedValue();
        document.getElementById('tagSortOrderInput').value = 'excellent, good';

        await manager.saveInputSetting('tagSortOrderInput', 'tag_sort_order');

        expect(manager.saveSetting).not.toHaveBeenCalled();
    });
});
