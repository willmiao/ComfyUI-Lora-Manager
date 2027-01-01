import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../../static/js/components/BrandMenu.js', () => ({
    switchUiMode: vi.fn(),
}));

vi.mock('../../../static/js/managers/ModalManager.js', () => ({
    modalManager: {
        closeModal: vi.fn(),
    },
}));

vi.mock('../../../static/js/utils/uiHelpers.js', () => ({
    showToast: vi.fn(),
}));

vi.mock('../../../static/js/state/index.js', () => {
    const settings = {};
    return {
        state: {
            global: {
                settings,
            },
            loadingManager: {
                showSimpleLoading: vi.fn(),
                hide: vi.fn(),
            },
        },
        createDefaultSettings: () => ({
            language: 'en',
        }),
    };
});

vi.mock('../../../static/js/api/modelApiFactory.js', () => ({
    resetAndReload: vi.fn(),
    getModelApiClient: vi.fn(),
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
import { showToast } from '../../../static/js/utils/uiHelpers.js';
import { switchUiMode } from '../../../static/js/components/BrandMenu.js';
import { state } from '../../../static/js/state/index.js';

const createManager = () => {
    state.global.settings = {};
    const initSettingsSpy = vi
        .spyOn(SettingsManager.prototype, 'initializeSettings')
        .mockResolvedValue();
    const initializeSpy = vi
        .spyOn(SettingsManager.prototype, 'initialize')
        .mockImplementation(() => {});

    const manager = new SettingsManager();

    initSettingsSpy.mockRestore();
    initializeSpy.mockRestore();

    return manager;
};

describe('SettingsManager classic UI mode switch', () => {
    let checkbox;

    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = '<input type="checkbox" id="webuiUiModeSwitch">';
        checkbox = document.getElementById('webuiUiModeSwitch');
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('writes the next cookie through the shared helper', () => {
        const manager = createManager();
        manager.switchToNewUi(checkbox);

        expect(switchUiMode).toHaveBeenCalledWith('next');
        expect(showToast).not.toHaveBeenCalled();
    });

    it('resets the switch and surfaces an error if the preference cannot be written', () => {
        const manager = createManager();
        switchUiMode.mockImplementationOnce(() => {
            throw new Error('cookie blocked');
        });
        checkbox.checked = true;

        manager.switchToNewUi(checkbox);

        expect(checkbox.checked).toBe(false);
        expect(showToast).toHaveBeenCalledWith(
            'toast.settings.settingSaveFailed',
            { message: 'cookie blocked' },
            'error'
        );
    });
});
