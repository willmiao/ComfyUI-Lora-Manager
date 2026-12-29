import { RecipeCard } from '../components/RecipeCard.js';
import { state, getCurrentPageState } from '../state/index.js';
import { showToast } from '../utils/uiHelpers.js';
import { translate } from '../utils/i18nHelpers.js';
import { captureScrollPosition, restoreScrollPosition } from '../utils/infiniteScroll.js';
import { WS_ENDPOINTS } from './apiConfig.js';
// Import from the dependency-light utils module, not baseModelApi.js, to
// avoid the baseModelApi <-> modelApiFactory import cycle on this page.
import { createScanEtaTracker } from '../utils/scanEtaUtils.js';

const RECIPE_ENDPOINTS = {
    list: '/api/lm/recipes',
    listPaths: '/api/lm/recipes/list-paths',
    detail: '/api/lm/recipe',
    scan: '/api/lm/recipes/scan',
    update: '/api/lm/recipe',
    roots: '/api/lm/recipes/roots',
    folders: '/api/lm/recipes/folders',
    folderTree: '/api/lm/recipes/folder-tree',
    unifiedFolderTree: '/api/lm/recipes/unified-folder-tree',
    move: '/api/lm/recipe/move',
    moveBulk: '/api/lm/recipes/move-bulk',
    bulkDelete: '/api/lm/recipes/bulk-delete',
    rematchBulk: '/api/lm/recipes/rematch-bulk',
    rematchSingle: '/api/lm/recipe/{recipe_id}/rematch',
};

const RECIPE_SIDEBAR_CONFIG = {
    config: {
        displayName: 'Recipe',
        supportsMove: true,
    },
    endpoints: RECIPE_ENDPOINTS,
};

export function extractRecipeId(filePath) {
    if (!filePath) return null;
    const basename = filePath.split('/').pop().split('\\').pop();
    const dotIndex = basename.lastIndexOf('.');
    return dotIndex > 0 ? basename.substring(0, dotIndex) : basename;
}

export async function fetchRecipeDetails(recipeId) {
    if (!recipeId) {
        throw new Error('Unable to determine recipe ID');
    }

    const encodedRecipeId = encodeURIComponent(recipeId);
    const response = await fetch(`${RECIPE_ENDPOINTS.detail}/${encodedRecipeId}`);
    if (!response.ok) {
        throw new Error(`Failed to load recipe: ${response.statusText}`);
    }

    return response.json();
}

export async function sendRecipeWorkflow(recipeId) {
    if (!recipeId) {
        throw new Error('Unable to determine recipe ID');
    }

    const encodedRecipeId = encodeURIComponent(recipeId);
    const response = await fetch(`${RECIPE_ENDPOINTS.detail}/${encodedRecipeId}/send-workflow`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
    });

    const result = await response.json();

    if (!response.ok) {
        return { success: false, error: result.error || response.statusText };
    }

    return result;
}

/**
 * Build the recipe list query shared by the paginated list and the lightweight
 * key resolver used by Classic Ctrl+A.
 */
function buildRecipeListQuery(page = 1, pageSize = 100) {
    const pageState = getCurrentPageState();
    const params = new URLSearchParams({
        page: page,
        page_size: pageSize || pageState.pageSize || 20,
        sort_by: pageState.sortBy
    });

    if (pageState.showFavoritesOnly) {
        params.append('favorite', 'true');
    }

    if (pageState.activeFolder !== null && pageState.activeFolder !== undefined) {
        params.append('folder', pageState.activeFolder);
        params.append('recursive', pageState.searchOptions?.recursive !== false);
    } else if (pageState.searchOptions?.recursive !== undefined) {
        params.append('recursive', pageState.searchOptions.recursive);
    }

    if (pageState.customFilter?.active && pageState.customFilter?.recipeId) {
        return { params, customRecipeId: pageState.customFilter.recipeId };
    }

    // Add custom filter for Lora if present
    if (pageState.customFilter?.active && pageState.customFilter?.loraHash) {
        params.append('lora_hash', pageState.customFilter.loraHash);
        params.append('bypass_filters', 'true');
    } else if (pageState.customFilter?.active && pageState.customFilter?.checkpointHash) {
        params.append('checkpoint_hash', pageState.customFilter.checkpointHash);
        params.append('bypass_filters', 'true');
    } else {
        // Normal filtering logic

        // Add search filter if present
        if (pageState.filters?.search) {
            params.append('search', pageState.filters.search);

            // Add search option parameters
            if (pageState.searchOptions) {
                params.append('search_title', pageState.searchOptions.title.toString());
                params.append('search_tags', pageState.searchOptions.tags.toString());
                params.append('search_lora_name', pageState.searchOptions.loraName.toString());
                params.append('search_lora_model', pageState.searchOptions.loraModel.toString());
                params.append('search_prompt', (pageState.searchOptions.prompt || false).toString());
                params.append('fuzzy', 'true');
            }
        }

        // Add base model filters
        if (pageState.filters?.baseModel && pageState.filters.baseModel.length) {
            // Check for empty wildcard marker - if present, no models should match
            const EMPTY_WILDCARD_MARKER = '__EMPTY_WILDCARD_RESULT__';
            if (pageState.filters.baseModel.length === 1 &&
                pageState.filters.baseModel[0] === EMPTY_WILDCARD_MARKER) {
                return { params, empty: true };
            }
            params.append('base_models', pageState.filters.baseModel.join(','));
        }

        // Add tag filters
        if (pageState.filters?.tags && Object.keys(pageState.filters.tags).length) {
            Object.entries(pageState.filters.tags).forEach(([tag, filterState]) => {
                if (filterState === 'include') {
                    params.append('tag_include', tag);
                } else if (filterState === 'exclude') {
                    params.append('tag_exclude', tag);
                }
            });
        }

        // Add LoRA availability filter (no statuses selected = no filtering)
        if (pageState.filters?.loraAvailability && pageState.filters.loraAvailability.length > 0) {
            params.append('lora_availability', pageState.filters.loraAvailability.join(','));
        }

        // Add has-workflow filter
        if (pageState.filters?.hasWorkflow) {
            params.append('has_workflow', 'true');
        }
    }

    return { params };
}

/**
 * Fetch recipes with pagination for virtual scrolling
 * @param {number} page - Page number to fetch
 * @param {number} pageSize - Number of items per page
 * @returns {Promise<Object>} Object containing items, total count, and pagination info
 */
export async function fetchRecipesPage(page = 1, pageSize = 100) {

    try {
        const { params, customRecipeId, empty } = buildRecipeListQuery(page, pageSize);

        // If we have a specific recipe ID to load
        if (customRecipeId) {
            // Special case: load specific recipe
            const response = await fetch(
                `${RECIPE_ENDPOINTS.detail}/${encodeURIComponent(customRecipeId)}`
            );

            if (!response.ok) {
                throw new Error(`Failed to load recipe: ${response.statusText}`);
            }

            const recipe = await response.json();

            // Return in expected format
            return {
                items: [recipe],
                totalItems: 1,
                totalPages: 1,
                currentPage: 1,
                hasMore: false
            };
        }

        if (empty) {
            return {
                items: [],
                totalItems: 0,
                totalPages: 0,
                currentPage: page,
                hasMore: false
            };
        }

        // Fetch recipes
        const response = await fetch(`${RECIPE_ENDPOINTS.list}?${params.toString()}`);

        if (!response.ok) {
            throw new Error(`Failed to load recipes: ${response.statusText}`);
        }

        const data = await response.json();

        return {
            items: data.items,
            totalItems: data.total,
            totalPages: data.total_pages,
            currentPage: page,
            hasMore: page < data.total_pages
        };
    } catch (error) {
        console.error('Error fetching recipes:', error);
        showToast('toast.recipes.fetchFailed', { message: error.message }, 'error');
        throw error;
    }
}

/**
 * Resolve every recipe file path matching the active filters. Used by the
 * Classic UI Ctrl+A / Select all action so it covers results beyond the pages
 * the virtual scroller has loaded. The virtual scroller keys recipe selections
 * by item.file_path (not recipe id), so request that identity explicitly.
 */
export async function fetchAllRecipePaths() {
    const { params, customRecipeId, empty } = buildRecipeListQuery(1, 100);
    if (empty) {
        return { paths: [], total: 0 };
    }
    if (customRecipeId) {
        const response = await fetch(`${RECIPE_ENDPOINTS.detail}/${encodeURIComponent(customRecipeId)}`);
        if (!response.ok) {
            throw new Error(`Failed to load recipe: ${response.statusText}`);
        }
        const recipe = await response.json();
        const path = typeof recipe?.file_path === 'string' ? recipe.file_path : '';
        return { paths: path ? [path] : [], total: path ? 1 : 0 };
    }

    params.set('key', 'file_path');
    const response = await fetch(`${RECIPE_ENDPOINTS.listPaths}?${params.toString()}`);
    if (!response.ok) {
        throw new Error(`Failed to load recipe paths: ${response.statusText}`);
    }
    const data = await response.json();
    const paths = Array.isArray(data.paths)
        ? data.paths.filter((path) => typeof path === 'string' && Boolean(path))
        : [];
    return {
        paths,
        total: typeof data.total === 'number' ? data.total : paths.length
    };
}

/**
 * Reset and reload models using virtual scrolling
 * @param {Object} options - Operation options
 * @returns {Promise<Object>} The fetch result
 */
export async function resetAndReloadWithVirtualScroll(options = {}) {
    const {
        modelType = 'lora',
        updateFolders = false,
        fetchPageFunction,
        preserveScroll = false
    } = options;

    const pageState = getCurrentPageState();
    const scrollSnapshot = preserveScroll ? captureScrollPosition() : null;

    try {
        pageState.isLoading = true;

        // Reset page counter
        pageState.currentPage = 1;

        const pageSize = state.virtualScroller?.pageSize || pageState.pageSize || 100;
        const result = await fetchPageFunction(1, pageSize);

        // Update the virtual scroller
        state.virtualScroller.refreshWithData(
            result.items,
            result.totalItems,
            result.hasMore
        );

        // Update state
        pageState.hasMore = result.hasMore;
        pageState.currentPage = 2; // Next page will be 2

        if (scrollSnapshot) {
            await restoreScrollPosition(scrollSnapshot);
        } else if (state.virtualScroller?.scrollContainer) {
            state.virtualScroller.scrollContainer.scrollTop = 0;
        }

        return result;
    } catch (error) {
        console.error(`Error reloading ${modelType}s:`, error);
        showToast('toast.recipes.reloadFailed', { modelType: modelType, message: error.message }, 'error');
        throw error;
    } finally {
        pageState.isLoading = false;
    }
}

/**
 * Load more models using virtual scrolling
 * @param {Object} options - Operation options
 * @returns {Promise<Object>} The fetch result
 */
export async function loadMoreWithVirtualScroll(options = {}) {
    const {
        modelType = 'lora',
        resetPage = false,
        updateFolders = false,
        fetchPageFunction,
        preserveScroll = false
    } = options;

    const pageState = getCurrentPageState();
    const scrollSnapshot = preserveScroll ? captureScrollPosition() : null;

    try {
        // Start loading state
        pageState.isLoading = true;

        // Reset to first page if requested
        if (resetPage) {
            pageState.currentPage = 1;
        }

        const pageSize = state.virtualScroller?.pageSize || pageState.pageSize || 100;
        const result = await fetchPageFunction(pageState.currentPage, pageSize);

        // Update virtual scroller with the new data
        state.virtualScroller.refreshWithData(
            result.items,
            result.totalItems,
            result.hasMore
        );

        // Update state
        pageState.hasMore = result.hasMore;
        pageState.currentPage = 2; // Next page to load would be 2

        if (scrollSnapshot) {
            await restoreScrollPosition(scrollSnapshot);
        }

        return result;
    } catch (error) {
        console.error(`Error loading ${modelType}s:`, error);
        showToast('toast.recipes.loadFailed', { modelType: modelType, message: error.message }, 'error');
        throw error;
    } finally {
        pageState.isLoading = false;
    }
}

/**
 * Reset and reload recipes using virtual scrolling
 * @param {boolean} updateFolders - Whether to update folder tags
 * @returns {Promise<Object>} The fetch result
 */
export async function resetAndReload(updateFolders = false, options = {}) {
    return resetAndReloadWithVirtualScroll({
        modelType: 'recipe',
        updateFolders,
        fetchPageFunction: fetchRecipesPage,
        preserveScroll: options.preserveScroll === true
    });
}

/**
 * Refreshes the recipe list by triggering a backend scan, then reloading.
 * @param {boolean} fullRebuild - If true, fully rebuild the cache; if false, incremental scan
 */
export async function syncChanges() {
    return refreshRecipes(false);
}

export async function refreshRecipes(fullRebuild = true) {
    const actionText = translate(
        fullRebuild ? 'common.scanProgress.actionFullRebuild' : 'common.scanProgress.actionRefresh',
        {},
        fullRebuild ? 'Full rebuild' : 'Refresh'
    );
    const actionLowerText = translate(
        fullRebuild ? 'common.scanProgress.actionRebuildLower' : 'common.scanProgress.actionRefreshLower',
        {},
        fullRebuild ? 'rebuild' : 'refresh'
    );
    const initialMessage = translate(
        fullRebuild ? 'common.scanProgress.fullRebuilding' : 'common.scanProgress.refreshing',
        { type: RECIPE_SIDEBAR_CONFIG.config.displayName },
        `${fullRebuild ? 'Full rebuild' : 'Refreshing'} Recipes...`
    );
    const etaTracker = createScanEtaTracker();
    let ws = null;

    const handleScanProgress = (data) => {
        if (typeof data.progress === 'number') {
            state.loadingManager.setProgress(data.progress);
        }
        let statusText = translate(
            `common.scanProgress.stages.${data.stage}`,
            { total: data.total },
            data.stage || ''
        );
        if (data.status === 'processing' && data.total > 0) {
            statusText += ` (${data.processed}/${data.total})`;
            if (data.current_name) {
                statusText += ` ${data.current_name}`;
            }
            const etaText = etaTracker.update(data.processed, data.total);
            if (etaText) {
                statusText += ` | ${etaText}`;
            }
        }
        state.loadingManager.setStatus(statusText);
    };

    try {
        state.loadingManager.show(initialMessage, 0);

        // Connect to the shared progress channel for live scan updates.
        // Failure to connect must not block the refresh itself — fall back
        // to the plain loading indicator.
        ws = await connectScanProgressSocket(handleScanProgress);

        const url = new URL(RECIPE_ENDPOINTS.scan, window.location.origin);
        url.searchParams.append('full_rebuild', fullRebuild);

        const response = await fetch(url);

        if (!response.ok) {
            throw new Error(`Failed to refresh recipe cache: ${response.status} ${response.statusText}`);
        }

        const data = await response.json();
        if (data.status === 'cancelled') {
            showToast('toast.api.operationCancelled', {}, 'info');
            return;
        }

        await resetAndReload(false);

        showToast('toast.api.refreshComplete', { action: actionText }, 'success');
    } catch (error) {
        console.error('Error refreshing recipes:', error);
        showToast('toast.api.refreshFailed', { action: actionLowerText, type: 'recipe' }, 'error');
    } finally {
        if (ws) {
            ws.close();
        }
        state.loadingManager.hide();
        state.loadingManager.restoreProgressBar();
    }
}

/**
 * Connect to the shared fetch-progress WebSocket for recipe scan progress.
 * Returns null when the connection cannot be established (silent fallback).
 * @param {Function} onScanProgress - Handler for scan_progress messages
 * @returns {Promise<WebSocket|null>}
 */
async function connectScanProgressSocket(onScanProgress) {
    let socket = null;
    try {
        const wsProtocol = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
        socket = new WebSocket(`${wsProtocol}${window.location.host}${WS_ENDPOINTS.fetchProgress}`);

        await new Promise((resolve, reject) => {
            socket.onopen = resolve;
            socket.onerror = reject;
        });

        socket.onmessage = (event) => {
            let data;
            try {
                data = JSON.parse(event.data);
            } catch (parseError) {
                return;
            }
            // Only handle recipe scan progress; other operations share this
            // channel and must be ignored.
            if (data.type !== 'scan_progress' || data.model_type !== 'recipe') {
                return;
            }
            onScanProgress(data);
        };

        return socket;
    } catch (error) {
        if (socket) {
            try {
                socket.close();
            } catch (closeError) {
                // Ignore close errors during fallback
            }
        }
        return null;
    }
}

/**
 * Load more recipes with pagination - updated to work with VirtualScroller
 * @param {boolean} resetPage - Whether to reset to the first page
 * @returns {Promise<void>}
 */
export async function loadMoreRecipes(resetPage = false) {
    const pageState = getCurrentPageState();

    // Use virtual scroller if available
    if (state.virtualScroller) {
        return loadMoreWithVirtualScroll({
            modelType: 'recipe',
            resetPage,
            updateFolders: false,
            fetchPageFunction: fetchRecipesPage
        });
    }
}

/**
 * Create a recipe card instance from recipe data
 * @param {Object} recipe - Recipe data
 * @returns {HTMLElement} Recipe card DOM element
 */
export function createRecipeCard(recipe) {
    const recipeCard = new RecipeCard(recipe, (recipe) => {
        if (window.recipeManager) {
            window.recipeManager.showRecipeDetails(recipe);
        }
    });
    return recipeCard.element;
}

/**
 * Update recipe metadata on the server
 * @param {string} filePath - The file path of the recipe (e.g. D:/Workspace/ComfyUI/models/loras/recipes/86b4c335-ecfc-4791-89d2-3746e55a7614.webp)
 * @param {Object} updates - The metadata updates to apply
 * @returns {Promise<Object>} The updated recipe data
 */
export async function updateRecipeMetadata(filePath, updates, options = {}) {
    try {
        state.loadingManager.showSimpleLoading('Saving metadata...');
        const listFilePath = options.listFilePath || filePath;

        // Extract recipeId from filePath (basename without extension)
        const recipeId = extractRecipeId(filePath);
        if (!recipeId) {
            throw new Error('Unable to determine recipe ID');
        }

        const response = await fetch(`${RECIPE_ENDPOINTS.update}/${encodeURIComponent(recipeId)}/update`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(updates)
        });

        const data = await response.json();

        if (!data.success) {
            showToast('toast.recipes.updateFailed', { error: data.error }, 'error');
            throw new Error(data.error || 'Failed to update recipe');
        }

        state.virtualScroller.updateSingleItem(listFilePath, updates);

        return data;
    } catch (error) {
        console.error('Error updating recipe:', error);
        showToast('toast.recipes.updateError', { message: error.message }, 'error');
        throw error;
    } finally {
        state.loadingManager.hide();
    }
}

export class RecipeSidebarApiClient {
    constructor() {
        this.apiConfig = RECIPE_SIDEBAR_CONFIG;
    }

    async fetchUnifiedFolderTree() {
        const response = await fetch(this.apiConfig.endpoints.unifiedFolderTree);
        if (!response.ok) {
            throw new Error('Failed to fetch recipe folder tree');
        }
        return response.json();
    }

    async fetchModelRoots() {
        const response = await fetch(this.apiConfig.endpoints.roots);
        if (!response.ok) {
            throw new Error('Failed to fetch recipe roots');
        }
        return response.json();
    }

    async fetchModelFolders() {
        const response = await fetch(this.apiConfig.endpoints.folders);
        if (!response.ok) {
            throw new Error('Failed to fetch recipe folders');
        }
        return response.json();
    }

    async moveBulkModels(filePaths, targetPath) {
        if (!this.apiConfig.config.supportsMove) {
            showToast('toast.api.bulkMoveNotSupported', { type: this.apiConfig.config.displayName }, 'warning');
            return [];
        }

        const recipeIds = filePaths
            .map((path) => extractRecipeId(path))
            .filter((id) => !!id);

        if (recipeIds.length === 0) {
            showToast('recipes.bulk.noSelection', {}, 'warning');
            return [];
        }

        const response = await fetch(this.apiConfig.endpoints.moveBulk, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                recipe_ids: recipeIds,
                target_path: targetPath,
            }),
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(result.error || `Failed to move ${this.apiConfig.config.displayName}s`);
        }

        if (result.failure_count > 0) {
            showToast(
                'toast.api.bulkMovePartial',
                {
                    successCount: result.success_count,
                    type: this.apiConfig.config.displayName,
                    failureCount: result.failure_count,
                },
                'warning'
            );

            const failedFiles = (result.results || [])
                .filter((item) => !item.success)
                .map((item) => item.message || 'Unknown error');

            if (failedFiles.length > 0) {
                const failureMessage =
                    failedFiles.length <= 3
                        ? failedFiles.join('\n')
                        : `${failedFiles.slice(0, 3).join('\n')}\n(and ${failedFiles.length - 3} more)`;
                showToast('toast.api.bulkMoveFailures', { failures: failureMessage }, 'warning', 6000);
            }
        } else {
            showToast(
                'toast.api.bulkMoveSuccess',
                {
                    successCount: result.success_count,
                    type: this.apiConfig.config.displayName,
                },
                'success'
            );
        }

        return result.results || [];
    }

    async moveSingleModel(filePath, targetPath) {
        if (!this.apiConfig.config.supportsMove) {
            showToast('toast.api.moveNotSupported', { type: this.apiConfig.config.displayName }, 'warning');
            return null;
        }

        const recipeId = extractRecipeId(filePath);
        if (!recipeId) {
            showToast('toast.api.moveFailed', { message: 'Recipe ID missing' }, 'error');
            return null;
        }

        const response = await fetch(this.apiConfig.endpoints.move, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                recipe_id: recipeId,
                target_path: targetPath,
            }),
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(result.error || `Failed to move ${this.apiConfig.config.displayName}`);
        }

        if (result.message) {
            showToast('toast.api.moveInfo', { message: result.message }, 'info');
        } else {
            showToast('toast.api.moveSuccess', { type: this.apiConfig.config.displayName }, 'success');
        }

        return {
            original_file_path: result.original_file_path || filePath,
            new_file_path: result.new_file_path || filePath,
            folder: result.folder || '',
            message: result.message,
        };
    }

    async rematchBulkModels(filePaths, options = {}) {
        if (!filePaths || filePaths.length === 0) {
            throw new Error('No file paths provided');
        }

        const recipeIds = filePaths
            .map((path) => extractRecipeId(path))
            .filter((id) => !!id);

        if (recipeIds.length === 0) {
            throw new Error('No recipe IDs could be derived from file paths');
        }

        const body = { recipe_ids: recipeIds };
        // Only sent when opted in — the strict body stays exactly
        // {recipe_ids} for backward compatibility.
        if (options.relaxed === true) {
            body.relaxed = true;
        }

        const response = await fetch(this.apiConfig.endpoints.rematchBulk, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(result.error || 'Failed to rematch recipes');
        }

        return result;
    }

    async bulkDeleteModels(filePaths) {
        if (!filePaths || filePaths.length === 0) {
            throw new Error('No file paths provided');
        }

        const recipeIds = filePaths
            .map((path) => extractRecipeId(path))
            .filter((id) => !!id);

        if (recipeIds.length === 0) {
            throw new Error('No recipe IDs could be derived from file paths');
        }

        try {
            state.loadingManager?.showSimpleLoading('Deleting recipes...');

            const response = await fetch(this.apiConfig.endpoints.bulkDelete, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    recipe_ids: recipeIds,
                }),
            });

            const result = await response.json();

            if (!response.ok || !result.success) {
                throw new Error(result.error || 'Failed to delete recipes');
            }

            return {
                success: true,
                deleted_count: result.total_deleted,
                failed_count: result.total_failed || 0,
                errors: result.failed || [],
                // Undo batch fields — batch_id on merge success, batch_ids
                // array on merge failure
                batch_id: result.batch_id || null,
                batch_ids: result.batch_ids || null,
            };
        } finally {
            state.loadingManager?.hide();
        }
    }
}
