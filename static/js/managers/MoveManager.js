import { showToast } from '../utils/uiHelpers.js';
import { state, getCurrentPageState } from '../state/index.js';
import { modalManager } from './ModalManager.js';
import { bulkManager } from './BulkManager.js';
import { getModelApiClient } from '../api/modelApiFactory.js';
import { RecipeSidebarApiClient } from '../api/recipeApi.js';
import { FolderTreeManager } from '../components/FolderTreeManager.js';
import { sidebarManager } from '../components/SidebarManager.js';
import { getStorageItem, setStorageItem } from '../utils/storageHelpers.js';
import { translate } from '../utils/i18nHelpers.js';
import { MODEL_TYPES } from '../api/apiConfig.js';
import { resolveRootSelection } from '../utils/rootPaths.js';

class MoveManager {
    constructor() {
        this.currentFilePath = null;
        this.bulkFilePaths = null;
        this.folderTreeManager = new FolderTreeManager();
        this.initialized = false;
        this.recipeApiClient = null;
        this.useDefaultPath = false;
        this.modelRoots = [];

        // Bind methods
        this.updateTargetPath = this.updateTargetPath.bind(this);
        this.handleToggleDefaultPath = this.handleToggleDefaultPath.bind(this);
    }

    _getApiClient(modelType = null) {
        if (state.currentPageType === 'recipes') {
            if (!this.recipeApiClient) {
                this.recipeApiClient = new RecipeSidebarApiClient();
            }
            return this.recipeApiClient;
        }
        return getModelApiClient(modelType);
    }

    initializeEventListeners() {
        if (this.initialized) return;

        const modelRootSelect = document.getElementById('moveModelRoot');

        // Initialize model root directory selector
        modelRootSelect.addEventListener('change', async () => {
            await this.initializeFolderTree();
            this.updateTargetPath();
        });

        // Default path toggle handler
        const toggleInput = document.getElementById('moveUseDefaultPath');
        if (toggleInput) {
            toggleInput.addEventListener('change', this.handleToggleDefaultPath);
        }

        this.initialized = true;
    }

    /**
     * Toast key for a failed move, named for whatever the current page holds
     * (models / recipes / workflows).
     */
    _moveFailedKey() {
        if (state.currentPageType === MODEL_TYPES.WORKFLOW) return 'workflows.modals.move.failed';
        if (state.currentPageType === 'recipes') return 'recipes.move.failed';
        return 'toast.models.moveFailed';
    }

    /**
     * Toast key for "nothing selected" while starting a bulk move.
     */
    _noSelectionKey() {
        if (state.currentPageType === MODEL_TYPES.WORKFLOW) return 'workflows.bulk.noSelection';
        if (state.currentPageType === 'recipes') return 'recipes.bulk.noSelection';
        return 'toast.models.noModelsSelected';
    }

    async showMoveModal(filePath, modelType = null) {
        // Reset state
        this.currentFilePath = null;
        this.bulkFilePaths = null;

        const apiClient = this._getApiClient(modelType);
        const modelConfig = apiClient.apiConfig.config;
        // Workflows are a separate library, so their copy must say "workflow"
        // rather than reusing the model wording. The recipe client has no
        // modelType, so the page type is the authority here.
        const isWorkflow = state.currentPageType === MODEL_TYPES.WORKFLOW;

        // Handle bulk mode
        if (filePath === 'bulk') {
            const selectedPaths = Array.from(state.selectedModels);
            if (selectedPaths.length === 0) {
                showToast(this._noSelectionKey(), {}, 'warning');
                return;
            }
            this.bulkFilePaths = selectedPaths;
            const title = `Move ${selectedPaths.length} ${modelConfig.displayName}s`;
            document.getElementById('moveModalTitle').textContent = isWorkflow
                ? translate('workflows.modals.move.bulkTitle', { count: selectedPaths.length }, title)
                : title;
        } else {
            // Single file mode
            this.currentFilePath = filePath;
            const title = `Move ${modelConfig.displayName}`;
            document.getElementById('moveModalTitle').textContent = isWorkflow
                ? translate('workflows.modals.move.title', {}, title)
                : title;
        }

        // Update UI labels based on model type
        const rootLabel = `Select ${modelConfig.displayName} Root:`;
        const targetHint = `Select a ${modelConfig.displayName.toLowerCase()} root directory`;
        document.getElementById('moveRootLabel').textContent = isWorkflow
            ? translate('workflows.modals.move.selectRoot', {}, rootLabel)
            : rootLabel;
        document.getElementById('moveTargetPathDisplay').querySelector('.path-text').textContent = isWorkflow
            ? translate('workflows.modals.move.targetHint', {}, targetHint)
            : targetHint;

        // Clear folder path input
        const folderPathInput = document.getElementById('moveFolderPath');
        if (folderPathInput) {
            folderPathInput.value = '';
        }

        // Reset folder tree selection
        if (this.folderTreeManager) {
            this.folderTreeManager.clearSelection();
        }

        try {
            // Fetch model roots
            const modelRootSelect = document.getElementById('moveModelRoot');
            let rootsData;
            if (modelType) {
                rootsData = await apiClient.fetchModelRoots(modelType);
            } else {
                rootsData = await apiClient.fetchModelRoots();
            }

            if (!rootsData.roots || rootsData.roots.length === 0) {
                throw new Error(isWorkflow
                    ? translate('workflows.modals.move.noRoots', {}, 'No workflow roots found')
                    : `No ${modelConfig.displayName.toLowerCase()} roots found`);
            }

            // Populate model root selector
            modelRootSelect.innerHTML = rootsData.roots.map(root =>
                `<option value="${root}">${root}</option>`
            ).join('');

            // Set default root if available
            const settingsKey = `default_${modelConfig.singularName}_root`;
            const defaultRoot = state.global.settings[settingsKey];
            modelRootSelect.value = resolveRootSelection(rootsData.roots, defaultRoot);

            // Store roots for path calculations
            this.modelRoots = rootsData.roots || [];

            // Initialize event listeners
            this.initializeEventListeners();

            // Setup folder tree manager
            this.folderTreeManager.init({
                onPathChange: (path) => {
                    this.updateTargetPath();
                },
                elementsPrefix: 'move'
            });

            // Initialize folder tree
            await this.initializeFolderTree();

            // Load default path setting
            this.loadDefaultPathSetting(apiClient.modelType || state.currentPageType);

            this.updateTargetPath();
            modalManager.showModal('moveModal', null, () => {
                // Cleanup on modal close
                if (this.folderTreeManager) {
                    this.folderTreeManager.destroy();
                }
            });

        } catch (error) {
            console.error(`Error fetching ${modelConfig.displayName.toLowerCase()} roots or folders:`, error);
            showToast(this._moveFailedKey(), { message: error.message }, 'error');
        }
    }

    loadDefaultPathSetting(modelType) {
        const storageKey = `use_default_path_${modelType}`;
        this.useDefaultPath = getStorageItem(storageKey, false);

        const toggleInput = document.getElementById('moveUseDefaultPath');
        if (toggleInput) {
            toggleInput.checked = this.useDefaultPath;
            this.updatePathSelectionUI();
        }
    }

    handleToggleDefaultPath(event) {
        this.useDefaultPath = event.target.checked;

        // Save to localStorage per page type (the recipe client has no modelType)
        const apiClient = this._getApiClient();
        const storageKey = `use_default_path_${apiClient.modelType || state.currentPageType}`;
        setStorageItem(storageKey, this.useDefaultPath);

        this.updatePathSelectionUI();
        this.updateTargetPath();
    }

    updatePathSelectionUI() {
        const manualSelection = document.getElementById('moveManualPathSelection');
        if (!manualSelection) return;

        if (this.useDefaultPath) {
            manualSelection.classList.add('disabled');
            // Disable all inputs and buttons inside manualSelection
            manualSelection.querySelectorAll('input, select, button').forEach(el => {
                el.disabled = true;
                el.tabIndex = -1;
            });
        } else {
            manualSelection.classList.remove('disabled');
            manualSelection.querySelectorAll('input, select, button').forEach(el => {
                el.disabled = false;
                el.tabIndex = 0;
            });
        }
    }

    async initializeFolderTree() {
        try {
            const apiClient = this._getApiClient();
            // Fetch unified folder tree, including empty directories so they
            // can be selected as move targets
            const treeData = await apiClient.fetchUnifiedFolderTree({ includeEmpty: true });

            if (treeData.success) {
                // Load tree data into folder tree manager
                await this.folderTreeManager.loadTree(treeData.tree);
            } else {
                console.error('Failed to fetch folder tree:', treeData.error);
                showToast('toast.import.folderTreeFailed', {}, 'error');
            }
        } catch (error) {
            console.error('Error initializing folder tree:', error);
            showToast('toast.import.folderTreeError', {}, 'error');
        }
    }

    updateTargetPath() {
        const pathDisplay = document.getElementById('moveTargetPathDisplay');
        const modelRoot = document.getElementById('moveModelRoot').value;
        const apiClient = this._getApiClient();
        const config = apiClient.apiConfig.config;

        let fullPath = modelRoot || translate('modals.download.selectTypeRoot', { type: config.displayName });

        if (modelRoot) {
            if (this.useDefaultPath) {
                // Show actual template path; an empty/absent template means a
                // flat layout, so keep the root as-is.
                // The recipe client exposes no modelType; fall back to the page
                // type so the template lookup stays a miss instead of throwing.
                const singularType = config.singularName
                    || (apiClient.modelType || '').replace(/s$/, '')
                    || state.currentPageType;
                const templates = state.global?.settings?.download_path_templates;
                const template = templates?.[singularType];
                if (template) {
                    fullPath += `/${template}`;
                }
            } else {
                // Show manual path selection
                const selectedPath = this.folderTreeManager ? this.folderTreeManager.getSelectedPath() : '';
                if (selectedPath) {
                    fullPath += '/' + selectedPath;
                }
            }
        }

        pathDisplay.innerHTML = `<span class="path-text">${fullPath}</span>`;
    }

    /**
     * Get relative folder path from absolute file path
     * @param {string} absolutePath 
     * @returns {string} Relative folder path using forward slashes
     */
    _getRelativeFolder(absolutePath) {
        if (!absolutePath) return '';
        const normalizedPath = absolutePath.replace(/\\/g, '/');

        for (const root of this.modelRoots || []) {
            const normalizedRoot = root.replace(/\\/g, '/');
            if (normalizedPath.startsWith(normalizedRoot)) {
                let relative = normalizedPath.substring(normalizedRoot.length);
                if (relative.startsWith('/')) relative = relative.substring(1);

                // Get the directory part
                const lastSlash = relative.lastIndexOf('/');
                if (lastSlash === -1) return ''; // In the root itself
                return relative.substring(0, lastSlash);
            }
        }
        return '';
    }

    /**
     * Check if a model should be visible based on its relative folder and current page state
     * @param {string} relativeFolder 
     * @param {Object} pageState 
     * @returns {boolean}
     */
    _isModelVisible(relativeFolder, pageState) {
        if (!pageState) return true;
        // If no folder filter is active, check search recursive option
        if (pageState.activeFolder === null) return true;

        const activeFolder = pageState.activeFolder || '';
        const recursive = pageState.searchOptions?.recursive ?? true;

        const normalizedActive = activeFolder.replace(/\\/g, '/').replace(/\/$/, '');
        const normalizedRelative = relativeFolder.replace(/\\/g, '/').replace(/\/$/, '');

        if (recursive) {
            // Visible if it's in activeFolder or any subfolder
            // Special case for root: if activeFolder is empty, everything is visible in recursive mode
            if (normalizedActive === '') return true;
            
            return normalizedRelative === normalizedActive ||
                normalizedRelative.startsWith(normalizedActive + '/');
        } else {
            // Only visible if it's exactly in activeFolder
            return normalizedRelative === normalizedActive;
        }
    }

    async moveModel() {
        const selectedRoot = document.getElementById('moveModelRoot').value;
        const apiClient = this._getApiClient();
        const config = apiClient.apiConfig.config;

        if (!selectedRoot) {
            showToast('toast.models.pleaseSelectRoot', { type: config.displayName.toLowerCase() }, 'error');
            return;
        }

        // Get selected folder path from folder tree manager
        const targetFolder = this.useDefaultPath ? '' : this.folderTreeManager.getSelectedPath();

        let targetPath = selectedRoot;
        if (targetFolder) {
            targetPath = `${targetPath}/${targetFolder}`;
        }

        try {
            let movedFiles = []; // Array of { original_file_path, new_file_path }

            if (this.bulkFilePaths) {
                // Bulk move mode
                const results = await apiClient.moveBulkModels(this.bulkFilePaths, targetPath, this.useDefaultPath);
                movedFiles = (results || [])
                    .filter(r => r.success)
                    .map(r => ({
                        original_file_path: r.original_file_path,
                        new_file_path: r.new_file_path,
                        sub_type: r.cache_entry?.sub_type
                    }));

                // Deselect moving items and exit bulk mode
                this.bulkFilePaths.forEach(path => bulkManager.deselectItem(path));
                if (state.bulkMode) bulkManager.toggleBulkMode();
            } else {
                // Single move mode
                const result = await apiClient.moveSingleModel(this.currentFilePath, targetPath, this.useDefaultPath);
                if (result) {
                    movedFiles.push({
                        original_file_path: result.original_file_path || this.currentFilePath,
                        new_file_path: result.new_file_path,
                        // The backend recalculates location-derived fields
                        // (e.g. checkpoint -> diffusion_model) during the move;
                        // carry them so the card re-renders with the new type.
                        sub_type: result.cache_entry?.sub_type
                    });
                }

                // Deselect moving item
                bulkManager.deselectItem(this.currentFilePath);
            }

            // Update VirtualScroller in-place instead of full reload
            if (movedFiles.length > 0 && state.virtualScroller) {
                // Get current page state for folder filter check
                const pageState = getCurrentPageState();
                const normalizedActive = (pageState.activeFolder || '').replace(/\\/g, '/').replace(/\/$/, '');
                const isRecursive = pageState.searchOptions?.recursive ?? true;
                const isFolderFiltered = pageState.activeFolder !== null;

                // Determine which items are still visible after the move
                const pathsToRemove = [];
                const pathsToUpdate = []; // { originalPath, newData }

                for (const moved of movedFiles) {
                    if (!moved.original_file_path) continue;

                    if (isFolderFiltered) {
                        // Compute relative folder of the new path
                        const newRelativeFolder = this._getRelativeFolder(moved.new_file_path);
                        const normalizedNewFolder = newRelativeFolder.replace(/\\/g, '/').replace(/\/$/, '');

                        // Check if the new location is still within the active folder
                        let stillVisible;
                        if (isRecursive) {
                            stillVisible = normalizedActive === '' ||
                                normalizedNewFolder === normalizedActive ||
                                normalizedNewFolder.startsWith(normalizedActive + '/');
                        } else {
                            stillVisible = normalizedNewFolder === normalizedActive;
                        }

                        if (stillVisible) {
                            const newData = {
                                file_path: moved.new_file_path,
                                folder: newRelativeFolder
                            };
                            if (moved.sub_type) newData.sub_type = moved.sub_type;
                            pathsToUpdate.push({
                                originalPath: moved.original_file_path,
                                newData
                            });
                        } else {
                            pathsToRemove.push(moved.original_file_path);
                        }
                    } else {
                        // No folder filter active — items remain visible, just update path
                        const newData = {
                            file_path: moved.new_file_path,
                            folder: this._getRelativeFolder(moved.new_file_path)
                        };
                        if (moved.sub_type) newData.sub_type = moved.sub_type;
                        pathsToUpdate.push({
                            originalPath: moved.original_file_path,
                            newData
                        });
                    }
                }

                // Apply updates to the VirtualScroller
                if (pathsToRemove.length > 0) {
                    state.virtualScroller.removeMultipleItemsByFilePath(pathsToRemove);
                }
                for (const update of pathsToUpdate) {
                    state.virtualScroller.updateSingleItem(update.originalPath, update.newData);
                }
            }

            // Refresh folder tree in sidebar (no model data reload)
            await sidebarManager.refresh();

            modalManager.closeModal('moveModal');

        } catch (error) {
            console.error('Error moving model(s):', error);
            showToast(this._moveFailedKey(), { message: error.message }, 'error');
        }
    }
}

export const moveManager = new MoveManager();
