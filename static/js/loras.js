import { appCore } from './core.js';
import { state } from './state/index.js';
import { updateCardsForBulkMode } from './components/shared/ModelCard.js';
import { createPageControls } from './components/controls/index.js';
import { confirmDelete, closeDeleteModal, confirmExclude, closeExcludeModal } from './utils/modalUtils.js';
import { ModelDuplicatesManager } from './components/ModelDuplicatesManager.js';
import { initActiveFiltersSync } from './utils/activeFiltersSync.js';
import { applyTemporaryModelLaunch } from './utils/temporaryModelLaunch.js';
import {
    applySettingsDeepLinkControls,
    cleanSettingsDeepLinkParams,
    normalizeSettingsDeepLink,
} from './utils/settingsDeepLink.js';

// Capture the deep-link open intent at module evaluation before URL normalization.
const INITIAL_PARAMS = new URLSearchParams(window.location.search);
const INITIAL_OPEN_PARAM = INITIAL_PARAMS.get('open');
const INITIAL_DEEP_LINK = normalizeSettingsDeepLink({
    openParam: INITIAL_OPEN_PARAM,
    settingsQuery: INITIAL_PARAMS.get('settings_query'),
    settingsTarget: INITIAL_PARAMS.get('settings_target'),
});

async function openRequestedDuplicatesIfAny() {
    if (!INITIAL_DEEP_LINK.valid || (!INITIAL_OPEN_PARAM && !INITIAL_DEEP_LINK.shouldOpenSettings)) return;
    try {
        if (INITIAL_DEEP_LINK.shouldOpenSettings) {
            window.modalManager?.showModal('settingsModal');
            if (INITIAL_DEEP_LINK.query || INITIAL_DEEP_LINK.target) {
                setTimeout(() => applySettingsDeepLinkControls(INITIAL_DEEP_LINK), 0);
                setTimeout(() => applySettingsDeepLinkControls(INITIAL_DEEP_LINK), 300);
            }
        } else if (INITIAL_OPEN_PARAM === 'duplicates') {
            if (window.modelDuplicatesManager?.findDuplicates) {
                await window.modelDuplicatesManager.findDuplicates();
            } else {
                document.getElementById('findDuplicatesBtn')?.click();
            }
        } else if (INITIAL_OPEN_PARAM === 'update') {
            const { updateService } = await import('./managers/UpdateService.js');
            if (typeof updateService?.toggleUpdateModal === 'function') {
                updateService.toggleUpdateModal();
            } else {
                window.modalManager?.showModal('updateModal');
            }
        } else if (INITIAL_OPEN_PARAM === 'help') {
            if (window.modalManager?.showModal) window.modalManager.showModal('helpModal');
            else window.modalManager?.toggleModal('helpModal');
        } else if (INITIAL_OPEN_PARAM === 'doctor') {
            window.modalManager?.showModal('doctorModal');
            setTimeout(() => document.getElementById('doctorRefreshBtn')?.click(), 80);
        }
    } finally {
        try {
            history.replaceState(
                history.state,
                '',
                cleanSettingsDeepLinkParams(window.location.href),
            );
        } catch (_) { /* ignore history rewrite failures */ }
    }
}

export async function openLinkedLoraModel() {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const filePath = params.get('model');
    if (!filePath) return;

    try {
        const [{ getModelApiClient }, { showModelModal }] = await Promise.all([
            import('./api/modelApiFactory.js'),
            import('./components/shared/ModelModal.js'),
        ]);
        const model = await getModelApiClient('loras').fetchDetailsByName(filePath);
        await showModelModal(model, 'loras');
    } catch (error) {
        console.warn('Failed to open the linked LoRA:', error);
    } finally {
        if (window.location.hash) {
            history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
        }
    }
}

// Initialize the LoRA page
export class LoraPageManager {
    constructor() {
        // Add bulk mode to state
        state.bulkMode = false;
        state.selectedLoras = new Set();
        
        // Initialize page controls
        this.pageControls = createPageControls('loras');
        
        // Initialize the ModelDuplicatesManager
        this.duplicatesManager = new ModelDuplicatesManager(this);
        
        // Expose necessary functions to the page that still need global access
        // These will be refactored in future updates
        this._exposeRequiredGlobalFunctions();
    }
    
    _exposeRequiredGlobalFunctions() {
        // Only expose what's still needed globally
        // Most functionality is now handled by the PageControls component
        window.confirmDelete = confirmDelete;
        window.closeDeleteModal = closeDeleteModal;
        window.confirmExclude = confirmExclude;
        window.closeExcludeModal = closeExcludeModal;
        
        // Expose duplicates manager
        window.modelDuplicatesManager = this.duplicatesManager;
        window.loraPageManager = this;
    }
    
    async initialize() {
        // Initialize cards for current bulk mode state (should be false initially)
        updateCardsForBulkMode(state.bulkMode);

        // Initialize common page features (including context menus and virtual scroll)
        appCore.initializePageFeatures();

        // Mirror active filters to the backend for the ComfyUI-side autocomplete
        initActiveFiltersSync('loras');
    }
}

export async function initializeLoraPage() {
    // Initialize core application
    await appCore.initialize();
    applyTemporaryModelLaunch('loras');

    // Initialize page-specific functionality
    const loraPage = new LoraPageManager();
    await loraPage.initialize();
    await openLinkedLoraModel();
    await openRequestedDuplicatesIfAny();

    return loraPage;
}

window.addEventListener('hashchange', openLinkedLoraModel);

// Initialize everything when DOM is ready
document.addEventListener('DOMContentLoaded', initializeLoraPage);
