import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../../static/js/managers/ModalManager.js', () => ({
    modalManager: {
        closeModal: vi.fn(),
        showModal: vi.fn(),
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
    DEFAULT_FILENAME_TEMPLATES: {},
    DEFAULT_PRIORITY_TAG_CONFIG: {},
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
import { showToast } from '../../../static/js/utils/uiHelpers.js';

const originalLocation = window.location;

const createManager = () => {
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

const mockLocationHref = (href) => {
    const parsed = new URL(href);
    const locationMock = {
        href: parsed.href,
        pathname: parsed.pathname,
        search: parsed.search,
        hash: parsed.hash,
        origin: parsed.origin,
        assign: vi.fn(),
    };
    Object.defineProperty(window, 'location', {
        value: locationMock,
        configurable: true,
        writable: true,
    });
    return locationMock;
};

const renderSelect = (value = 'legacy') => {
    document.body.innerHTML = `
        <select id="webuiUiModeSelect">
            <option value="next">New UI</option>
            <option value="legacy">Classic UI</option>
            <option value="invalid">Invalid</option>
        </select>
    `;
    const select = document.getElementById('webuiUiModeSelect');
    select.value = value;
    return select;
};

beforeEach(() => {
    state.global.settings = { language: 'en', webui_ui_mode: 'legacy' };
    document.body.innerHTML = '';
    vi.clearAllMocks();
});

afterEach(() => {
    Object.defineProperty(window, 'location', {
        value: originalLocation,
        configurable: true,
        writable: true,
    });
    delete global.fetch;
});

describe('SettingsManager WebUI UI mode setting', () => {
    it('treats webui_ui_mode as a backend setting', () => {
        const manager = createManager();
        expect(manager.isBackendSetting('webui_ui_mode')).toBe(true);
    });

    it('reflects the active classic interface in loadSettingsToUI', async () => {
        const manager = createManager();
        const asyncLoaders = [
            'loadSidecarStorageSettings', 'loadDownloadPathTemplates', 'loadFilenameTemplates',
            'loadTagSortOrderSettings', 'loadPriorityTagSettings', 'loadMetadataArchiveSettings',
            'loadBackupSettings', 'loadBaseModelMappings', 'loadDownloadRootRules', 'loadLoraRoots',
            'loadCheckpointRoots', 'loadEmbeddingRoots', 'loadUnetRoots', 'loadOtherRoots',
            'loadExtraFolderPaths', 'loadModelPaths', 'loadDownloadBackendSettings', 'loadProxySettings',
            '_fetchProviderModelsAsync',
        ];
        const domNoOps = [
            'updateRangeControl', 'updateApiKeyStatus', 'updateHfApiKeyStatus', 'updateLlmApiKeyStatus',
            'updateSendToWorkflowSectionVisibility', 'updateComfyUISettingsVisibility',
            'renderDownloadSkipBaseModels', 'setDownloadSkipBaseModelsPanelOpen',
            'updateRecipesLayoutControls', 'updateExampleImagesOpenSettingsVisibility',
            'updateOtherModelsControls', 'updateWorkflowsControls', 'updateWildcardsControls',
            'attachPathField',
        ];
        asyncLoaders.forEach((name) => { manager[name] = vi.fn().mockResolvedValue(undefined); });
        domNoOps.forEach((name) => { manager[name] = vi.fn(); });

        const select = renderSelect('next');
        state.global.settings.webui_ui_mode = 'next';
        await manager.loadSettingsToUI();
        expect(select.value).toBe('legacy');
    });

    it('POSTs webui_ui_mode to /api/lm/settings and navigates without ui/open params or hash', async () => {
        const manager = createManager();
        const select = renderSelect('next');
        state.global.settings.webui_ui_mode = 'legacy';
        const locationMock = mockLocationHref(
            'http://localhost/comfyui/loras?ui=1&open=settings&folder=sub%2Fdir&q=foo#model=123'
        );
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ success: true }),
        });

        await manager.saveWebuiUiModeSetting();

        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledWith('/api/lm/settings', expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ webui_ui_mode: 'next' }),
        }));
        expect(state.global.settings.webui_ui_mode).toBe('next');
        expect(locationMock.assign).toHaveBeenCalledWith('/comfyui/loras');
        expect(showToast).not.toHaveBeenCalled();
        expect(select.value).toBe('next');
    });

    it('preserves current module path and statistics tab across UI switch', async () => {
        const manager = createManager();
        renderSelect('next');
        state.global.settings.webui_ui_mode = 'legacy';
        const locationMock = mockLocationHref(
            'http://localhost/comfy/statistics?tab=downloads&days=30&ui=legacy#chart'
        );
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ success: true }),
        });

        await manager.saveWebuiUiModeSetting();
        expect(locationMock.assign).toHaveBeenCalledWith('/comfy/statistics?tab=downloads&days=30');

        const backSelect = renderSelect('legacy');
        state.global.settings.webui_ui_mode = 'next';
        const backLocation = mockLocationHref('http://localhost/comfy/loras/recipes?ui=next');
        await manager.saveWebuiUiModeSetting();
        expect(backLocation.assign).toHaveBeenCalledWith('/comfy/loras/recipes');
        expect(backSelect.value).toBe('legacy');
    });

    it('reverts select and state and shows error toast when save fails', async () => {
        const manager = createManager();
        const select = renderSelect('next');
        state.global.settings.webui_ui_mode = 'legacy';
        const locationMock = mockLocationHref('http://localhost/loras?ui=1');
        global.fetch = vi.fn().mockResolvedValue({
            ok: false,
            json: async () => ({ success: false, error: 'boom' }),
        });

        await manager.saveWebuiUiModeSetting();

        expect(select.value).toBe('legacy');
        expect(state.global.settings.webui_ui_mode).toBe('legacy');
        expect(locationMock.assign).not.toHaveBeenCalled();
        expect(showToast).toHaveBeenCalledWith(
            'toast.settings.settingSaveFailed',
            { message: 'Failed to save setting to backend' },
            'error',
        );
    });

    it('ignores invalid mode values without saving or navigating', async () => {
        const manager = createManager();
        const select = renderSelect('invalid');
        state.global.settings.webui_ui_mode = 'next';
        const locationMock = mockLocationHref('http://localhost/loras?ui=1');
        global.fetch = vi.fn();

        await manager.saveWebuiUiModeSetting();

        expect(global.fetch).not.toHaveBeenCalled();
        expect(locationMock.assign).not.toHaveBeenCalled();
        expect(select.value).toBe('next');
    });
});
