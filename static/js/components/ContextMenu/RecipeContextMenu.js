import { BaseContextMenu } from './BaseContextMenu.js';
import { ModelContextMenuMixin } from './ModelContextMenuMixin.js';
import { showToast, copyToClipboard, sendLoraToWorkflow, sendImageToWorkflow } from '../../utils/uiHelpers.js';
import { isVideoPreviewUrl } from '../../utils/mediaTypes.js';
import { isModelWeightFile } from '../../utils/modelFileTypes.js';
import { setSessionItem, removeSessionItem } from '../../utils/storageHelpers.js';
import { updateRecipeMetadata } from '../../api/recipeApi.js';
import { state } from '../../state/index.js';
import { moveManager } from '../../managers/MoveManager.js';
import { rematchModalManager } from '../../managers/RematchModalManager.js';
import { showRematchSummary } from '../RematchSummaryModal.js';
import { probeExtension, delegateReimport, getCivitaiImageInfo } from '../../utils/extensionReimportBridge.js';
import { withBasePath } from '../../utils/basePath.js';

export class RecipeContextMenu extends BaseContextMenu {
    constructor() {
        super('recipeContextMenu', '.model-card');
        this.nsfwSelector = document.getElementById('nsfwLevelSelector');
        this.modelType = 'recipe';

        this.initNSFWSelector();
    }

    // Use the updateRecipeMetadata implementation from recipeApi
    async saveModelMetadata(filePath, data) {
        return updateRecipeMetadata(filePath, data);
    }

    // Override resetAndReload for recipe context
    async resetAndReload() {
        const { resetAndReload } = await import('../../api/recipeApi.js');
        return resetAndReload(false, { preserveScroll: true });
    }

    prepareMenu(card) {
        // Get recipe data to check for missing LoRAs
        const recipeId = card.dataset.id;
        const missingLorasItem = this.menu.querySelector('.download-missing-item');

        if (recipeId && missingLorasItem) {
            // Check if this card has missing LoRAs
            const hasMissingLoras = Boolean(card.querySelector('.lora-count.missing'));

            // Show/hide the download missing LoRAs option based on missing status
            if (hasMissingLoras) {
                missingLorasItem.style.display = 'flex';
            } else {
                missingLorasItem.style.display = 'none';
            }
        }

        const sendImageItem = this.menu.querySelector('[data-action="sendimage"]');
        if (sendImageItem) {
            const imagePath = card.dataset.filepath || '';
            const canSend = Boolean(imagePath)
                && !isVideoPreviewUrl(imagePath)
                && !state?.global?.settings?.standalone_mode;
            sendImageItem.style.display = canSend ? 'flex' : 'none';
        }
    }

    handleMenuAction(action) {
        // First try to handle with common actions from ModelContextMenuMixin
        if (ModelContextMenuMixin.handleCommonMenuActions.call(this, action)) {
            return;
        }

        // Handle recipe-specific actions
        const recipeId = this.currentCard.dataset.id;

        switch (action) {
            case 'details':
                // Show recipe details
                this.currentCard.click();
                break;
            case 'copy':
                // Copy recipe syntax to clipboard
                this.copyRecipeSyntax();
                break;
            case 'sendappend':
                // Send recipe to workflow (append mode)
                this.sendRecipeToWorkflow(false);
                break;
            case 'sendreplace':
                // Send recipe to workflow (replace mode)
                this.sendRecipeToWorkflow(true);
                break;
            case 'sendimage':
                this.sendRecipeImageToWorkflow();
                break;
            case 'share':
                // Share recipe
                this.currentCard.querySelector('.fa-share-alt')?.click();
                break;
            case 'move':
                moveManager.showMoveModal(this.currentCard.dataset.filepath);
                break;
            case 'delete':
                // The card header no longer carries a delete icon (it now
                // mirrors the model cards with a copy-syntax action), so
                // trigger the card's delete flow directly.
                this.currentCard._recipeCardInstance?.showDeleteConfirmation?.();
                break;
            case 'viewloras':
                // View all LoRAs in the recipe
                this.viewRecipeLoRAs(recipeId);
                break;
            case 'download-missing':
                // Download missing LoRAs
                this.downloadMissingLoRAs(recipeId);
                break;
            case 'rematch':
                // Rematch recipe resources to local models
                this.rematchRecipe(recipeId);
                break;
            case 'reimport':
                this.reimportRecipe(recipeId);
                break;
        }
    }

    // New method to copy recipe syntax to clipboard
    copyRecipeSyntax() {
        const recipeId = this.currentCard.dataset.id;
        if (!recipeId) {
            showToast('recipes.contextMenu.copyRecipe.missingId', {}, 'error');
            return;
        }

        fetch(`/api/lm/recipe/${recipeId}/syntax`)
            .then(response => response.json())
            .then(data => {
                if (data.success && data.syntax) {
                    copyToClipboard(data.syntax, 'Recipe syntax copied to clipboard');
                } else {
                    throw new Error(data.error || 'No syntax returned');
                }
            })
            .catch(err => {
                console.error('Failed to copy recipe syntax: ', err);
                showToast('recipes.contextMenu.copyRecipe.failed', {}, 'error');
            });
    }

    // New method to send recipe to workflow
    sendRecipeToWorkflow(replaceMode) {
        const recipeId = this.currentCard.dataset.id;
        if (!recipeId) {
            showToast('recipes.contextMenu.sendRecipe.missingId', {}, 'error');
            return;
        }

        fetch(`/api/lm/recipe/${recipeId}/syntax`)
            .then(response => response.json())
            .then(data => {
                if (data.success && data.syntax) {
                    return sendLoraToWorkflow(data.syntax, replaceMode, 'recipe');
                } else {
                    throw new Error(data.error || 'No syntax returned');
                }
            })
            .catch(err => {
                console.error('Failed to send recipe to workflow: ', err);
                showToast('recipes.contextMenu.sendRecipe.failed', {}, 'error');
            });
    }

    // Send the recipe's preview image to a ComfyUI image input node
    sendRecipeImageToWorkflow() {
        const imagePath = this.currentCard?.dataset.filepath;
        if (!imagePath) {
            showToast('recipes.contextMenu.sendImage.missingImage', {}, 'error');
            return;
        }

        sendImageToWorkflow({ path: imagePath });
    }

    // View all LoRAs in the recipe
    viewRecipeLoRAs(recipeId) {
        if (!recipeId) {
            showToast('recipes.contextMenu.viewLoras.missingId', {}, 'error');
            return;
        }

        // First get the recipe details to access its LoRAs
        fetch(`/api/lm/recipe/${recipeId}`)
            .then(response => response.json())
            .then(recipe => {
                // Clear any previous filters first
                removeSessionItem('recipe_to_lora_filterLoraHash');
                removeSessionItem('recipe_to_lora_filterLoraHashes');
                removeSessionItem('filterRecipeName');
                removeSessionItem('viewLoraDetail');

                // Collect all hashes from the recipe's LoRAs
                const loraHashes = recipe.loras
                    .filter(lora => lora.hash)
                    .map(lora => lora.hash.toLowerCase());

                if (loraHashes.length > 0) {
                    // Store the LoRA hashes and recipe name in session storage
                    setSessionItem('recipe_to_lora_filterLoraHashes', JSON.stringify(loraHashes));
                    setSessionItem('filterRecipeName', recipe.title);

                    // Navigate to the LoRAs page
                    window.location.href = withBasePath('/loras');
                } else {
                    showToast('recipes.contextMenu.viewLoras.noLorasFound', {}, 'info');
                }
            })
            .catch(error => {
                console.error('Error loading recipe LoRAs:', error);
                showToast('recipes.contextMenu.viewLoras.loadError', { message: error.message }, 'error');
            });
    }

    // Download missing LoRAs
    async downloadMissingLoRAs(recipeId) {
        if (!recipeId) {
            showToast('recipes.contextMenu.downloadMissing.missingId', {}, 'error');
            return;
        }

        try {
            // First get the recipe details
            const response = await fetch(`/api/lm/recipe/${recipeId}`);
            const recipe = await response.json();

            // Get missing LoRAs (still downloadable: not deleted from the
            // source and hash still resolvable)
            const missingLoras = recipe.loras.filter(lora => !lora.inLibrary && !lora.isDeleted && !lora.hashInvalid);

            if (missingLoras.length === 0) {
                showToast('recipes.contextMenu.downloadMissing.noMissingLoras', {}, 'info');
                return;
            }

            // Show loading toast
            state.loadingManager.showSimpleLoading('Getting version info for missing LoRAs...');

            // Get version info for each missing LoRA
            const missingLorasWithVersionInfoPromises = missingLoras.map(async lora => {
                let endpoint;

                // Determine which endpoint to use based on available data
                if (lora.modelVersionId) {
                    endpoint = `/api/lm/loras/civitai/model/version/${lora.modelVersionId}`;
                } else if (lora.hash) {
                    endpoint = `/api/lm/loras/civitai/model/hash/${lora.hash}`;
                } else {
                    console.error("Missing both hash and modelVersionId for lora:", lora);
                    return null;
                }

                const versionResponse = await fetch(endpoint);
                const versionInfo = await versionResponse.json();

                // Return original lora data combined with version info
                return {
                    ...lora,
                    civitaiInfo: versionInfo
                };
            });

            // Wait for all API calls to complete
            const lorasWithVersionInfo = await Promise.all(missingLorasWithVersionInfoPromises);

            // Filter out null values (failed requests)
            const validLoras = lorasWithVersionInfo.filter(lora => lora !== null);

            if (validLoras.length === 0) {
                showToast('recipes.contextMenu.downloadMissing.getInfoFailed', {}, 'error');
                return;
            }

            // Prepare data for import manager using the retrieved information
            const recipeData = {
                loras: validLoras.map(lora => {
                    const civitaiInfo = lora.civitaiInfo;
                    const modelFile = civitaiInfo.files ?
                        civitaiInfo.files.find(file => isModelWeightFile(file.type)) : null;

                    return {
                        // Basic lora info
                        name: civitaiInfo.model?.name || lora.name,
                        version: civitaiInfo.name || '',
                        strength: lora.strength || 1.0,

                        // Model identifiers
                        modelId: lora.modelId || lora.model_id || civitaiInfo.modelId,
                        hash: modelFile?.hashes?.SHA256?.toLowerCase() || lora.hash,
                        id: civitaiInfo.id || lora.modelVersionId,

                        // Metadata
                        thumbnailUrl: civitaiInfo.images?.[0]?.url || '',
                        baseModel: civitaiInfo.baseModel || '',
                        downloadUrl: civitaiInfo.downloadUrl || '',
                        size: modelFile ? (modelFile.sizeKB * 1024) : 0,
                        file_name: modelFile ? modelFile.name.split('.')[0] : '',

                        // Status flags
                        existsLocally: false,
                        isDeleted: civitaiInfo.error === "Model not found",
                        isEarlyAccess: !!civitaiInfo.earlyAccessEndsAt,
                        earlyAccessEndsAt: civitaiInfo.earlyAccessEndsAt || ''
                    };
                })
            };

            // Call ImportManager's download missing LoRAs method
            window.importManager.downloadMissingLoras(recipeData, recipeId);
        } catch (error) {
            console.error('Error downloading missing LoRAs:', error);
            showToast('recipes.contextMenu.downloadMissing.prepareError', { message: error.message }, 'error');
        } finally {
            if (state.loadingManager) {
                state.loadingManager.hide();
            }
        }
    }

    async rematchRecipe(recipeId) {
        if (!recipeId) {
            showToast('toast.recipes.rematchFailed', { message: 'Missing recipe ID' }, 'error');
            return;
        }

        // Capture before any await: the menu's click handler nulls currentCard
        const filePath = this.currentCard?.dataset?.filepath;

        // Collect options (relaxed matching) before starting anything; the
        // run only begins when the user confirms the dialog.
        rematchModalManager.showOptionsModal({
            scope: 'single',
            onConfirm: ({ relaxed }) => this._startRematchRecipe(recipeId, filePath, relaxed),
        });
    }

    async _startRematchRecipe(recipeId, filePath, relaxed = false) {
        try {
            showToast('Rematching recipe to local models...', {}, 'info');

            const response = await fetch(`/api/lm/recipe/${recipeId}/rematch`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ relaxed: !!relaxed }),
            });
            const result = await response.json();

            if (result.success) {
                const matchedEntries = result.matched_entries || result.rematched || 0;
                const failures = result.errors || 0;
                const unresolvedEntries = result.unresolved_entries || 0;
                const l4Matches = Array.isArray(result.l4_matches) ? result.l4_matches : [];
                // Complete no-op (nothing matched, nothing unresolved, no
                // errors) keeps the lightweight toast; anything else opens
                // the post-run summary modal.
                const isNoop = matchedEntries === 0 && unresolvedEntries === 0 && failures === 0;

                if (matchedEntries > 0) {
                    const detailResponse = await fetch(`/api/lm/recipe/${recipeId}`);
                    if (detailResponse.ok) {
                        const updatedRecipe = await detailResponse.json();
                        if (filePath && state.virtualScroller) {
                            state.virtualScroller.updateSingleItem(filePath, updatedRecipe);
                        }
                    }
                }

                if (isNoop) {
                    showToast('toast.recipes.rematchSkipped', { total: 1 }, 'info');
                } else {
                    showRematchSummary({
                        scope: 'single',
                        total: 1,
                        matchedRecipes: result.matched_recipes || (matchedEntries > 0 ? 1 : 0),
                        matchedEntries,
                        unresolvedRecipes: result.unresolved_recipes || 0,
                        unresolvedEntries,
                        skipped: result.skipped || 0,
                        errors: failures,
                        l4Matches,
                    });
                }
            } else {
                throw new Error(result.error || 'Rematch failed');
            }
        } catch (error) {
            console.error('Error rematching recipe:', error);
            showToast('toast.recipes.rematchFailed', { message: error.message }, 'error');
        }
    }

    async reimportRecipe(recipeId) {
        if (!recipeId) {
            showToast('recipes.contextMenu.reimport.missingId', {}, 'error');
            return;
        }

        // Recipes imported from a CivitAI image page can carry incomplete
        // metadata (0 LoRAs); the companion browser extension can re-import
        // them with the full page data. Fall back to the native path whenever
        // the extension is absent, unlicensed, or the delegation fails.
        const recipeItem = state.virtualScroller?.items?.find(item => item?.id === recipeId);
        const civitaiImage = getCivitaiImageInfo(recipeItem?.source_path);
        if (civitaiImage) {
            try {
                const probe = await probeExtension();
                if (probe?.supported && probe?.licenseValid) {
                    await this.reimportViaExtension(recipeId, civitaiImage, recipeItem?.title || '');
                    return;
                }
            } catch (error) {
                console.warn('Extension re-import unavailable, using native path:', error);
            }
        }

        state.loadingManager.showSimpleLoading('Re-importing recipe from source...');

        try {
            const response = await fetch(`/api/lm/recipe/${recipeId}/reimport`, {
                method: 'POST'
            });
            const result = await response.json();

            if (result.success) {
                state.loadingManager.hide();
                showToast('toast.recipes.reimportSuccess', {}, 'success');
                const { resetAndReload } = await import('../../api/recipeApi.js');
                resetAndReload(false, { preserveScroll: false });
            } else {
                throw new Error(result.error || 'Re-import failed');
            }
        } catch (error) {
            console.error('Error reimporting recipe:', error);
            state.loadingManager.hide();
            showToast('recipes.contextMenu.reimport.failed', { message: error.message }, 'error');
        }
    }

    // Re-import a single CivitAI-image recipe through the companion browser
    // extension. Throws on delegation failure so the caller can fall back to
    // the native path.
    async reimportViaExtension(recipeId, civitaiImage, title) {
        state.loadingManager.showSimpleLoading('Re-importing recipe via browser extension...');

        try {
            const { failed } = await delegateReimport([{
                recipeId,
                imageId: civitaiImage.imageId,
                imageUrl: civitaiImage.imageUrl,
                title,
            }]);

            state.loadingManager.hide();
            if (failed > 0) {
                showToast('recipes.contextMenu.reimport.failed', { message: 'Extension re-import failed' }, 'error');
            } else {
                showToast('toast.recipes.reimportSuccess', {}, 'success');
            }
            const { resetAndReload } = await import('../../api/recipeApi.js');
            resetAndReload(false, { preserveScroll: false });
        } catch (error) {
            state.loadingManager.hide();
            throw error;
        }
    }
}

// Mix in shared methods from ModelContextMenuMixin
Object.assign(RecipeContextMenu.prototype, ModelContextMenuMixin);
