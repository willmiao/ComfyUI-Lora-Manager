import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const initializeAppMock = vi.fn().mockResolvedValue(undefined);
const initializePageFeaturesMock = vi.fn();
const toggleUpdateModalMock = vi.fn();
const updateServiceMock = { toggleUpdateModal: toggleUpdateModalMock };

vi.mock('../../../static/js/core.js', () => ({
    appCore: {
        initialize: initializeAppMock,
        initializePageFeatures: initializePageFeaturesMock,
    },
}));

vi.mock('../../../static/js/state/index.js', () => ({
    state: {},
}));

vi.mock('../../../static/js/components/shared/ModelCard.js', () => ({
    updateCardsForBulkMode: vi.fn(),
}));

vi.mock('../../../static/js/components/controls/index.js', () => ({
    createPageControls: vi.fn(() => ({})),
}));

vi.mock('../../../static/js/utils/modalUtils.js', () => ({
    confirmDelete: vi.fn(),
    closeDeleteModal: vi.fn(),
    confirmExclude: vi.fn(),
    closeExcludeModal: vi.fn(),
}));

vi.mock('../../../static/js/components/ModelDuplicatesManager.js', () => ({
    ModelDuplicatesManager: vi.fn(() => ({})),
}));

vi.mock('../../../static/js/utils/temporaryModelLaunch.js', () => ({
    applyTemporaryModelLaunch: vi.fn(),
}));

vi.mock('../../../static/js/utils/activeFiltersSync.js', () => ({
    initActiveFiltersSync: vi.fn(),
}));

vi.mock('../../../static/js/managers/UpdateService.js', () => ({
    updateService: updateServiceMock,
}));

const importAndBootPage = async (url) => {
    vi.resetModules();
    window.history.replaceState({}, '', url);
    const { initializeLoraPage } = await import('../../../static/js/loras.js');
    await initializeLoraPage();
};

describe('loras.js deep-link open param', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        updateServiceMock.toggleUpdateModal = toggleUpdateModalMock;
        initializeAppMock.mockResolvedValue(undefined);
        window.modalManager = { showModal: vi.fn() };
        window.history.replaceState({}, '', '/loras');
    });

    afterEach(() => {
        window.history.replaceState({}, '', '/loras');
        delete window.modalManager;
        delete window.modelDuplicatesManager;
        delete window.loraPageManager;
    });

    it('opens update modal via normal updateService flow and cleans open query param', async () => {
        await importAndBootPage('/loras?open=update&folder=styles');

        expect(toggleUpdateModalMock).toHaveBeenCalledTimes(1);
        expect(window.modalManager.showModal).not.toHaveBeenCalled();
        expect(window.location.pathname).toBe('/loras');
        expect(window.location.search).toBe('?folder=styles');
    });

    it('falls back to modalManager.showModal(updateModal) if toggleUpdateModal is unavailable', async () => {
        updateServiceMock.toggleUpdateModal = undefined;

        await importAndBootPage('/loras?open=update');

        expect(window.modalManager.showModal).toHaveBeenCalledWith('updateModal');
        expect(window.location.search).toBe('');
    });

    it('still opens settings modal for open=settings deep links', async () => {
        await importAndBootPage('/loras?open=settings');

        expect(window.modalManager.showModal).toHaveBeenCalledWith('settingsModal');
        expect(toggleUpdateModalMock).not.toHaveBeenCalled();
        expect(window.location.search).toBe('');
    });
});
