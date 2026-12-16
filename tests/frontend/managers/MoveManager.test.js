import { beforeEach, describe, expect, it, vi } from 'vitest';
import { moveManager } from '../../../static/js/managers/MoveManager.js';
import { state } from '../../../static/js/state/index.js';
import { modalManager } from '../../../static/js/managers/ModalManager.js';
import { getModelApiClient } from '../../../static/js/api/modelApiFactory.js';
import * as storageHelpers from '../../../static/js/utils/storageHelpers.js';

// Mock dependencies
vi.mock('../../../static/js/state/index.js', () => ({
    state: {
        currentPageType: 'loras',
        selectedModels: new Set(),
        global: {
            settings: {
                download_path_templates: {
                    lora: '{base_model}/unstaged'
                }
            }
        }
    },
    getCurrentPageState: vi.fn(() => ({ activeFolder: null, searchOptions: {} }))
}));

vi.mock('../../../static/js/managers/ModalManager.js', () => ({
    modalManager: {
        showModal: vi.fn(),
        closeModal: vi.fn()
    }
}));

vi.mock('../../../static/js/api/modelApiFactory.js', () => ({
    getModelApiClient: vi.fn()
}));

vi.mock('../../../static/js/utils/storageHelpers.js', () => ({
    getStorageItem: vi.fn(),
    setStorageItem: vi.fn()
}));

const { showToastMock } = vi.hoisted(() => ({ showToastMock: vi.fn() }));

vi.mock('../../../static/js/utils/uiHelpers.js', () => ({
    showToast: showToastMock
}));

vi.mock('../../../static/js/utils/i18nHelpers.js', () => ({
    translate: vi.fn((key, params = {}, fallback = null) => fallback || key)
}));

describe('MoveManager', () => {
    let mockApiClient;

    beforeEach(() => {
        vi.clearAllMocks();
        state.currentPageType = 'loras';
        state.selectedModels.clear();
        delete state.global.settings.default_lora_root;
        delete state.global.settings.default_checkpoint_root;
        delete state.global.settings.default_unet_root;
        delete state.virtualScroller;
        
        // Setup DOM
        document.body.innerHTML = `
            <div id="moveModal">
                <h2 id="moveModalTitle"></h2>
                <label id="moveRootLabel"></label>
                <select id="moveModelRoot"></select>
                <input type="checkbox" id="moveUseDefaultPath" />
                <div id="moveManualPathSelection">
                    <input id="moveFolderPath" />
                    <div id="moveFolderTree"></div>
                </div>
                <div id="moveTargetPathDisplay"><span class="path-text"></span></div>
                <div id="moveTypeChangeHint" class="move-type-change-hint" hidden></div>
            </div>
        `;

        mockApiClient = {
            apiConfig: {
                config: {
                    displayName: 'LoRA',
                    singularName: 'lora',
                    supportsMove: true
                },
                endpoints: {
                    moveModel: '/api/move'
                }
            },
            modelType: 'loras',
            fetchModelRoots: vi.fn().mockResolvedValue({ roots: ['/models/loras'] }),
            fetchUnifiedFolderTree: vi.fn().mockResolvedValue({ success: true, tree: {} }),
            moveSingleModel: vi.fn().mockResolvedValue({ success: true })
        };
        getModelApiClient.mockReturnValue(mockApiClient);
    });

    it('should reset folder selection when showing move modal', async () => {
        // Manually set a selected path in folderTreeManager
        moveManager.folderTreeManager.selectedPath = 'previous/path';
        
        await moveManager.showMoveModal('some/file.safetensors');
        
        expect(moveManager.folderTreeManager.getSelectedPath()).toBe('');
    });

    it('should fetch the folder tree including empty directories', async () => {
        await moveManager.initializeFolderTree();

        expect(mockApiClient.fetchUnifiedFolderTree).toHaveBeenCalledWith({ includeEmpty: true });
    });

    it('should name workflows in the move dialog on the workflows page', async () => {
        state.currentPageType = 'workflows';
        mockApiClient.modelType = 'workflows';
        mockApiClient.apiConfig.config.displayName = 'Workflow';

        try {
            await moveManager.showMoveModal('/library/workflows/flow.json');

            expect(document.getElementById('moveModalTitle').textContent).toBe('Move Workflow');
            expect(document.getElementById('moveRootLabel').textContent).toBe('Select Workflow Root:');
        } finally {
            state.currentPageType = 'loras';
            mockApiClient.modelType = 'loras';
            mockApiClient.apiConfig.config.displayName = 'LoRA';
        }
    });

    it('should keep the model wording in the move dialog on model pages', async () => {
        await moveManager.showMoveModal('/models/loras/a.safetensors');

        expect(document.getElementById('moveModalTitle').textContent).toBe('Move LoRA');
        expect(document.getElementById('moveRootLabel').textContent).toBe('Select LoRA Root:');
    });

    it('should move to the saved root spelled with Windows separators', async () => {
        state.global.settings.default_lora_root = 'D:\\AI\\LoRAs';
        mockApiClient.fetchModelRoots.mockResolvedValue({
            roots: ['C:/AI/LoRAs', 'D:/AI/LoRAs'],
        });
        await moveManager.showMoveModal('C:/AI/LoRAs/example.safetensors');
        moveManager.useDefaultPath = false;
        await moveManager.moveModel();

        expect(document.getElementById('moveModelRoot').value).toBe('D:/AI/LoRAs');
        expect(mockApiClient.moveSingleModel).toHaveBeenCalledWith(
            'C:/AI/LoRAs/example.safetensors',
            'D:/AI/LoRAs',
            false
        );
    });

    it('should use page-specific copy for move toasts', () => {
        state.currentPageType = 'recipes';
        expect(moveManager._moveFailedKey()).toBe('recipes.move.failed');
        expect(moveManager._noSelectionKey()).toBe('recipes.bulk.noSelection');

        state.currentPageType = 'workflows';
        expect(moveManager._moveFailedKey()).toBe('workflows.modals.move.failed');
        expect(moveManager._noSelectionKey()).toBe('workflows.bulk.noSelection');

        state.currentPageType = 'loras';
        expect(moveManager._moveFailedKey()).toBe('toast.models.moveFailed');
        expect(moveManager._noSelectionKey()).toBe('toast.models.noModelsSelected');
    });

    it('should use the page-specific warning when bulk-moving with nothing selected', async () => {
        state.currentPageType = 'workflows';
        state.selectedModels.clear();

        try {
            await moveManager.showMoveModal('bulk');
            expect(showToastMock).toHaveBeenCalledWith('workflows.bulk.noSelection', {}, 'warning');
            expect(mockApiClient.fetchModelRoots).not.toHaveBeenCalled();
        } finally {
            state.currentPageType = 'loras';
        }
    });

    it('should ignore manual folder selection when useDefaultPath is true', async () => {
        // Setup state
        moveManager.useDefaultPath = true;
        moveManager.currentFilePath = '/models/loras/flux/my-lora.safetensors';
        document.getElementById('moveModelRoot').innerHTML = '<option value="/models/loras">/models/loras</option>';
        document.getElementById('moveModelRoot').value = '/models/loras';
        
        // Manually set a selected path despite useDefaultPath being true
        moveManager.folderTreeManager.selectedPath = 'wrong/folder';
        
        await moveManager.moveModel();
        
        // Should call moveSingleModel with the root path, NOT including the 'wrong/folder'
        expect(mockApiClient.moveSingleModel).toHaveBeenCalledWith(
            '/models/loras/flux/my-lora.safetensors',
            '/models/loras',
            true
        );
    });

    it('should include manual folder selection when useDefaultPath is false', async () => {
        // Setup state
        moveManager.useDefaultPath = false;
        moveManager.currentFilePath = '/models/loras/flux/my-lora.safetensors';
        document.getElementById('moveModelRoot').innerHTML = '<option value="/models/loras">/models/loras</option>';
        document.getElementById('moveModelRoot').value = '/models/loras';
        
        // Set a selected path
        moveManager.folderTreeManager.selectedPath = 'my/organized/folder';
        
        await moveManager.moveModel();
        
        // Should call moveSingleModel with root + selected folder
        expect(mockApiClient.moveSingleModel).toHaveBeenCalledWith(
            '/models/loras/flux/my-lora.safetensors',
            '/models/loras/my/organized/folder',
            false
        );
    });

    it('should handle bulk move and ignore manual folder selection when useDefaultPath is true', async () => {
        // Setup state
        moveManager.useDefaultPath = true;
        moveManager.bulkFilePaths = [
            '/models/loras/flux/lora1.safetensors',
            '/models/loras/flux/lora2.safetensors'
        ];
        document.getElementById('moveModelRoot').innerHTML = '<option value="/models/loras">/models/loras</option>';
        document.getElementById('moveModelRoot').value = '/models/loras';
        
        // Manually set a selected path
        moveManager.folderTreeManager.selectedPath = 'wrong/folder';
        
        mockApiClient.moveBulkModels = vi.fn().mockResolvedValue({ success: true });
        
        await moveManager.moveModel();
        
        // Should call moveBulkModels with the root path, NOT including the 'wrong/folder'
        expect(mockApiClient.moveBulkModels).toHaveBeenCalledWith(
            moveManager.bulkFilePaths,
            '/models/loras',
            true
        );
    });

    it('should propagate the recalculated sub_type from the move response to the card', async () => {
        // Setup state: moving a checkpoint into the unet root
        moveManager.useDefaultPath = false;
        moveManager.bulkFilePaths = null;
        moveManager.currentFilePath = '/models/checkpoints/model.safetensors';
        moveManager.modelRoots = ['/models/checkpoints', '/models/unet'];
        document.getElementById('moveModelRoot').innerHTML = '<option value="/models/unet">/models/unet</option>';
        document.getElementById('moveModelRoot').value = '/models/unet';
        moveManager.folderTreeManager.selectedPath = '';

        const updateSingleItem = vi.fn();
        state.virtualScroller = {
            updateSingleItem,
            removeMultipleItemsByFilePath: vi.fn()
        };

        mockApiClient.moveSingleModel = vi.fn().mockResolvedValue({
            success: true,
            original_file_path: '/models/checkpoints/model.safetensors',
            new_file_path: '/models/unet/model.safetensors',
            cache_entry: { sub_type: 'diffusion_model' }
        });

        try {
            await moveManager.moveModel();

            expect(updateSingleItem).toHaveBeenCalledWith(
                '/models/checkpoints/model.safetensors',
                expect.objectContaining({
                    file_path: '/models/unet/model.safetensors',
                    sub_type: 'diffusion_model'
                })
            );
        } finally {
            delete state.virtualScroller;
        }
    });

    it('offers checkpoint and diffusion roots for checkpoint bulk moves and defaults by subtype', async () => {
        state.currentPageType = 'checkpoints';
        state.global.settings.default_checkpoint_root = '/models/checkpoints';
        state.global.settings.default_unet_root = '/models/unet';
        state.selectedModels.add('/models/unet/model-a.safetensors');
        document.body.insertAdjacentHTML(
            'beforeend',
            '<div class="model-card" data-filepath="/models/unet/model-a.safetensors" data-sub_type="diffusion_model"></div>'
        );
        mockApiClient.modelType = 'checkpoints';
        mockApiClient.apiConfig.config.displayName = 'Checkpoint';
        mockApiClient.apiConfig.config.singularName = 'checkpoint';
        mockApiClient.fetchModelRoots = vi.fn((modelType) => Promise.resolve({
            roots: modelType === 'diffusion_model' ? ['/models/unet'] : ['/models/checkpoints']
        }));

        await moveManager.showMoveModal('bulk');

        expect(mockApiClient.fetchModelRoots).toHaveBeenCalledWith('checkpoint');
        expect(mockApiClient.fetchModelRoots).toHaveBeenCalledWith('diffusion_model');
        const select = document.getElementById('moveModelRoot');
        expect(Array.from(select.options).map(option => option.value)).toEqual(
            expect.arrayContaining(['/models/checkpoints', '/models/unet'])
        );
        expect(select.querySelectorAll('optgroup')).toHaveLength(2);
        expect(select.value).toBe('/models/unet');
    });

    it('requires an explicit root for mixed checkpoint selections and warns about type changes', async () => {
        state.currentPageType = 'checkpoints';
        state.selectedModels.add('/models/checkpoints/model.safetensors');
        state.selectedModels.add('/models/unet/model.safetensors');
        document.body.insertAdjacentHTML(
            'beforeend',
            '<div class="model-card" data-filepath="/models/checkpoints/model.safetensors" data-sub_type="checkpoint"></div>' +
            '<div class="model-card" data-filepath="/models/unet/model.safetensors" data-sub_type="diffusion_model"></div>'
        );
        mockApiClient.apiConfig.config.displayName = 'Checkpoint';
        mockApiClient.apiConfig.config.singularName = 'checkpoint';
        mockApiClient.fetchModelRoots = vi.fn((modelType) => Promise.resolve({
            roots: modelType === 'diffusion_model' ? ['/models/unet'] : ['/models/checkpoints']
        }));

        await moveManager.showMoveModal('bulk');

        const select = document.getElementById('moveModelRoot');
        expect(select.value).toBe('');
        expect(select.options[0].disabled).toBe(true);

        select.value = '/models/checkpoints';
        moveManager.updateTargetPath();
        const hint = document.getElementById('moveTypeChangeHint');
        expect(hint.hidden).toBe(false);
        expect(hint.textContent).toBe('Models moved into this root are classified as Checkpoint.');

        select.value = '/models/unet';
        moveManager.updateTargetPath();
        expect(hint.textContent).toBe('Models moved into this root are classified as Diffusion Model.');
    });

    it('hides the type change hint when the destination root matches the subtype', async () => {
        state.currentPageType = 'checkpoints';
        state.selectedModels.add('/models/checkpoints/model.safetensors');
        document.body.insertAdjacentHTML(
            'beforeend',
            '<div class="model-card" data-filepath="/models/checkpoints/model.safetensors" data-sub_type="checkpoint"></div>'
        );
        state.global.settings.default_checkpoint_root = '/models/checkpoints';
        mockApiClient.apiConfig.config.displayName = 'Checkpoint';
        mockApiClient.apiConfig.config.singularName = 'checkpoint';
        mockApiClient.fetchModelRoots = vi.fn((modelType) => Promise.resolve({
            roots: modelType === 'diffusion_model' ? ['/models/unet'] : ['/models/checkpoints']
        }));

        await moveManager.showMoveModal('bulk');

        const select = document.getElementById('moveModelRoot');
        expect(select.value).toBe('/models/checkpoints');
        expect(document.getElementById('moveTypeChangeHint').hidden).toBe(true);
    });

    it('should omit sub_type from the card update when the response has no cache entry', async () => {
        moveManager.useDefaultPath = false;
        moveManager.bulkFilePaths = null;
        moveManager.currentFilePath = '/models/loras/a.safetensors';
        moveManager.modelRoots = ['/models/loras'];
        document.getElementById('moveModelRoot').innerHTML = '<option value="/models/loras">/models/loras</option>';
        document.getElementById('moveModelRoot').value = '/models/loras';
        moveManager.folderTreeManager.selectedPath = '';

        const updateSingleItem = vi.fn();
        state.virtualScroller = {
            updateSingleItem,
            removeMultipleItemsByFilePath: vi.fn()
        };

        mockApiClient.moveSingleModel = vi.fn().mockResolvedValue({
            success: true,
            original_file_path: '/models/loras/a.safetensors',
            new_file_path: '/models/loras/b/a.safetensors'
        });

        try {
            await moveManager.moveModel();

            expect(updateSingleItem).toHaveBeenCalledWith(
                '/models/loras/a.safetensors',
                expect.not.objectContaining({ sub_type: expect.anything() })
            );
        } finally {
            delete state.virtualScroller;
        }
    });
});
