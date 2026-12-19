import {
    getStorageItem,
    setStorageItem,
    removeStorageItem
} from '../utils/storageHelpers.js';
import { translate } from '../utils/i18nHelpers.js';
import { state } from '../state/index.js';
import { getModelApiClient } from '../api/modelApiFactory.js';
import { enableOtherModels, openOtherModelsSettings } from '../utils/otherModels.js';
import { extensionPromoManager } from './ExtensionPromoManager.js';

const COMMUNITY_SUPPORT_BANNER_ID = 'community-support';
const CACHE_HEALTH_BANNER_ID = 'cache-health-warning';
const OTHER_MODELS_BANNER_ID = 'other-models-announcement';
const BULK_FETCH_PROMPT_BANNER_ID = 'first-scan-bulk-fetch';
const COMMUNITY_SUPPORT_BANNER_DELAY_MS = 5 * 24 * 60 * 60 * 1000; // 5 days
const COMMUNITY_SUPPORT_FIRST_SEEN_AT_KEY = 'community_support_banner_first_seen_at';
const COMMUNITY_SUPPORT_VERSION_KEY = 'community_support_banner_state_version';
// Increment this version to reset the banner schedule after significant updates
const COMMUNITY_SUPPORT_STATE_VERSION = 'v2';
const KO_FI_URL = 'https://ko-fi.com/pixelpawsai';
const AFDIAN_URL = 'https://afdian.com/a/pixelpawsai';
const BANNER_HISTORY_KEY = 'banner_history';
const BANNER_HISTORY_VIEWED_AT_KEY = 'banner_history_viewed_at';
const BANNER_HISTORY_LIMIT = 20;
const HISTORY_EXCLUDED_IDS = new Set([]);

/**
 * Banner Service for managing notification banners
 */
class BannerService {
    constructor() {
        this.banners = new Map();
        this.container = null;
        this.initialized = false;
        // Only one banner is rendered at a time; this index selects which of
        // the active (non-dismissed) banners is currently displayed.
        this.currentBannerIndex = 0;
        this.recentHistory = this.loadBannerHistory();
        this.bannerHistoryViewedAt = this.loadBannerHistoryViewedAt();

        this.initializeCommunitySupportState();
    }

    /**
     * Initialize the banner service
     */
    async initialize() {
        if (this.initialized) return;

        this.container = document.getElementById('banner-container');
        if (!this.container) {
            console.warn('Banner container not found');
            return;
        }

        // Load dismissed banners from backend first (for persistence across browser modes)
        await this.loadDismissedBannersFromBackend();

        // Promotional banners compete with the first-run welcome page, the
        // initialization screen and the onboarding tour for the user's
        // attention, so they are only registered once the onboarding flow is
        // done (or skipped). Alert-style banners (startup messages,
        // cache-health warnings) are registered elsewhere and unaffected.
        const onboardingDone = getStorageItem('onboarding_completed') || getStorageItem('onboarding_skipped');
        const firstRunOrInitPage = document.getElementById('firstRunContainer') || document.getElementById('initializationContainer');
        const showPromos = Boolean(onboardingDone) && !firstRunOrInitPage;

        if (showPromos) {
            this.registerBanner('civitai-extension', {
                id: 'civitai-extension',
                title: translate(
                    'banners.civitaiExtension.title',
                    {},
                    'Bring LoRA Manager to Civitai'
                ),
                content: translate(
                    'banners.civitaiExtension.content',
                    {},
                    'See which models you already own and download models, recipes, and workflows with one click using LM Civitai Extension.'
                ),
                actions: [
                    {
                        text: translate('extension.actions.installChrome', {}, 'Install for Chrome'),
                        icon: 'fab fa-chrome',
                        url: 'https://chromewebstore.google.com/detail/lm-civitai-extension/capigligggeijgmocnaflanlbghnamgm?utm_source=lora_manager&utm_medium=web_ui&utm_campaign=lm_civitai_extension&utm_content=banner',
                        type: 'secondary'
                    },
                    {
                        text: translate('extension.actions.installFirefox', {}, 'Install for Firefox'),
                        icon: 'fab fa-firefox-browser',
                        url: 'https://github.com/willmiao/lm-civitai-extension-firefox/releases/latest/download/extension.xpi',
                        type: 'secondary'
                    },
                    {
                        text: translate('extension.actions.learnMore', {}, 'Learn more'),
                        icon: 'fas fa-book',
                        action: 'open-extension-modal',
                        url: 'https://github.com/willmiao/ComfyUI-Lora-Manager/wiki/LoRA-Manager-Civitai-Extension-(Chrome-Extension)',
                        type: 'tertiary'
                    }
                ],
                dismissible: true,
                priority: 1,
                onRegister: (bannerElement) => {
                    const learnMore = bannerElement.querySelector('[data-action="open-extension-modal"]');
                    learnMore?.addEventListener('click', event => {
                        event.preventDefault();
                        extensionPromoManager.open('banner');
                    });
                }
            });

            this.prepareCommunitySupportBanner();
            this.prepareOtherModelsBanner();
            await this.prepareBulkFetchPromptBanner();
        }

        await this.showActiveBanners();
        this.initialized = true;
    }

    /**
     * Load dismissed banners from backend settings
     * Falls back to localStorage if backend is unavailable
     */
    async loadDismissedBannersFromBackend() {
        try {
            const response = await fetch('/api/lm/settings');
            const data = await response.json();
            if (data.success && data.settings && Array.isArray(data.settings.dismissed_banners)) {
                // Merge backend dismissed banners with localStorage
                const backendDismissed = data.settings.dismissed_banners;
                const localDismissed = getStorageItem('dismissed_banners', []);
                
                // Use Set to get unique banner IDs
                const mergedDismissed = [...new Set([...backendDismissed, ...localDismissed])];
                
                // Save merged list to localStorage as cache
                if (mergedDismissed.length > 0) {
                    setStorageItem('dismissed_banners', mergedDismissed);
                }
            }
        } catch (e) {
            console.debug('Failed to fetch dismissed banners from backend, using localStorage');
        }
    }

    /**
     * Register a new banner
     * @param {string} id - Unique banner ID
     * @param {Object} bannerConfig - Banner configuration
     */
    registerBanner(id, bannerConfig) {
        this.banners.set(id, bannerConfig);

        if (!this.initialized || !this.container || this.isBannerDismissed(id)) {
            return;
        }

        // Preempt the currently displayed banner only when the new one has a
        // strictly higher priority (i.e. sorts earlier).
        const activeBanners = this.getSortedActiveBanners();
        const displayedId = this.container.querySelector('.banner-item')
            ?.getAttribute('data-banner-id');
        const newIndex = activeBanners.findIndex(banner => banner.id === id);
        const displayedIndex = activeBanners.findIndex(banner => banner.id === displayedId);
        if (displayedIndex === -1 || (newIndex !== -1 && newIndex < displayedIndex)) {
            this.currentBannerIndex = Math.max(newIndex, 0);
        }
        this.renderCurrentBanner();
    }

    /**
     * Check if a banner has been dismissed
     * @param {string} bannerId - Banner ID
     * @returns {boolean}
     */
    isBannerDismissed(bannerId) {
        // Check localStorage (which is synced with backend on load)
        const dismissedBanners = getStorageItem('dismissed_banners', []);
        return dismissedBanners.includes(bannerId);
    }

    /**
     * Dismiss a banner
     * @param {string} bannerId - Banner ID
     */
    async dismissBanner(bannerId) {
        const dismissedBanners = getStorageItem('dismissed_banners', []);
        let bannerAlreadyDismissed = dismissedBanners.includes(bannerId);
        
        if (!bannerAlreadyDismissed) {
            dismissedBanners.push(bannerId);
            setStorageItem('dismissed_banners', dismissedBanners);
            
            // Save to backend for persistence (survives incognito/private mode)
            await this.saveDismissedBannersToBackend(dismissedBanners);
        }

        // Remove banner from DOM
        const bannerElement = document.querySelector(`[data-banner-id="${bannerId}"]`);
        if (bannerElement) {
            // Call onRemove callback if provided
            const banner = this.banners.get(bannerId);
            if (banner && typeof banner.onRemove === 'function') {
                banner.onRemove(bannerElement);
            }

            bannerElement.style.animation = 'banner-slide-up 0.3s ease-in-out forwards';
            setTimeout(() => {
                this.renderCurrentBanner();
            }, 300);
        }

        if (!bannerAlreadyDismissed) {
            this.markBannerDismissed(bannerId);
        }
    }

    /**
     * Save dismissed banners to backend settings
     * @param {string[]} dismissedBanners - Array of dismissed banner IDs
     */
    async saveDismissedBannersToBackend(dismissedBanners) {
        try {
            await fetch('/api/lm/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ dismissed_banners: dismissedBanners })
            });
        } catch (e) {
            console.error('Failed to save dismissed banners to backend:', e);
        }
    }

    /**
     * Get active (non-dismissed) banners sorted by priority, highest first
     * @returns {Object[]}
     */
    getSortedActiveBanners() {
        return Array.from(this.banners.values())
            .filter(banner => !this.isBannerDismissed(banner.id))
            .sort((a, b) => (b.priority || 0) - (a.priority || 0));
    }

    /**
     * Show all active (non-dismissed) banners
     */
    async showActiveBanners() {
        if (!this.container) return;

        this.currentBannerIndex = 0;
        this.renderCurrentBanner();
    }

    /**
     * Render the currently selected banner into the container. Only one
     * banner is visible at a time; a pager lets the user cycle through the
     * remaining active banners.
     */
    renderCurrentBanner() {
        if (!this.container) return;

        const activeBanners = this.getSortedActiveBanners();

        this.container.innerHTML = '';

        if (activeBanners.length === 0) {
            this.currentBannerIndex = 0;
            this.updateContainerVisibility();
            return;
        }

        if (this.currentBannerIndex >= activeBanners.length) {
            this.currentBannerIndex = activeBanners.length - 1;
        }
        if (this.currentBannerIndex < 0) {
            this.currentBannerIndex = 0;
        }

        // Record every active banner once so dismissed/cycled-away banners
        // remain reachable through the notification center history.
        activeBanners.forEach(banner => this.recordBannerAppearance(banner));

        const banner = activeBanners[this.currentBannerIndex];
        const bannerElement = this.buildBannerElement(banner, activeBanners.length);
        this.container.appendChild(bannerElement);

        this.updateContainerVisibility();

        // Call onRegister callback if provided
        if (typeof banner.onRegister === 'function') {
            banner.onRegister(bannerElement);
        }
    }

    /**
     * Advance the displayed banner by offset, wrapping around
     * @param {number} offset - +1 for next, -1 for previous
     */
    showAdjacentBanner(offset) {
        const activeBanners = this.getSortedActiveBanners();
        if (activeBanners.length < 2) return;

        this.currentBannerIndex =
            (this.currentBannerIndex + offset + activeBanners.length) % activeBanners.length;
        this.renderCurrentBanner();
    }

    /**
     * Build a banner DOM element
     * @param {Object} banner - Banner configuration
     * @param {number} totalCount - Total number of active banners
     * @returns {HTMLElement}
     */
    buildBannerElement(banner, totalCount) {
        const bannerElement = document.createElement('div');
        bannerElement.className = 'banner-item';
        bannerElement.setAttribute('data-banner-id', banner.id);

        const actionsHtml = banner.actions ? banner.actions.map(action => {
            const actionAttribute = action.action ? `data-action="${action.action}"` : '';
            const href = action.url ? `href="${action.url}"` : 'href="#"';
            const target = action.url ? 'target="_blank" rel="noopener noreferrer"' : '';
            
            return `<a ${href} ${target} class="banner-action banner-action-${action.type}" ${actionAttribute}>
                <i class="${action.icon}"></i>
                <span>${action.text}</span>
            </a>`;
        }).join('') : '';

        const dismissButtonHtml = banner.dismissible ?
            `<button class="banner-dismiss" onclick="bannerService.dismissBanner('${banner.id}').catch(console.error)" title="Dismiss">
                <i class="fas fa-times"></i>
            </button>` : '';

        let pagerHtml = '';
        if (totalCount > 1) {
            const previousLabel = translate('banners.pager.previous', {}, 'Previous message');
            const nextLabel = translate('banners.pager.next', {}, 'Next message');
            const positionLabel = translate('banners.pager.position', {
                current: this.currentBannerIndex + 1,
                total: totalCount
            }, `Message ${this.currentBannerIndex + 1} of ${totalCount}`);

            pagerHtml = `
                <div class="banner-pager">
                    <button type="button" class="banner-pager-btn" data-pager="prev"
                            aria-label="${previousLabel}" title="${previousLabel}">
                        <i class="fas fa-chevron-left"></i>
                    </button>
                    <span class="banner-pager-indicator" aria-label="${positionLabel}">${this.currentBannerIndex + 1} / ${totalCount}</span>
                    <button type="button" class="banner-pager-btn" data-pager="next"
                            aria-label="${nextLabel}" title="${nextLabel}">
                        <i class="fas fa-chevron-right"></i>
                    </button>
                </div>`;
        }

        bannerElement.innerHTML = `
            <div class="banner-content">
                <div class="banner-text">
                    <h4 class="banner-title">${banner.title}</h4>
                    <p class="banner-description">${banner.content}</p>
                </div>
                <div class="banner-actions">
                    ${actionsHtml}
                </div>
                ${pagerHtml}
            </div>
            ${dismissButtonHtml}
        `;

        bannerElement.querySelectorAll('.banner-pager-btn').forEach(button => {
            button.addEventListener('click', (event) => {
                event.preventDefault();
                this.showAdjacentBanner(button.getAttribute('data-pager') === 'next' ? 1 : -1);
            });
        });

        return bannerElement;
    }

    /**
     * Check if a banner is currently rendered and visible
     * @param {string} bannerId
     * @returns {boolean}
     */
    isBannerVisible(bannerId) {
        const el = document.querySelector(`[data-banner-id="${bannerId}"]`);
        return !!el && el.offsetParent !== null;
    }

    /**
     * Update container visibility based on active banners
     */
    updateContainerVisibility() {
        if (!this.container) return;

        const hasActiveBanners = this.container.children.length > 0;
        this.container.style.display = hasActiveBanners ? 'block' : 'none';
    }

    /**
     * Clear all dismissed banners (for testing/admin purposes)
     */
    async clearDismissedBanners() {
        setStorageItem('dismissed_banners', []);
        
        // Also clear on backend
        try {
            await fetch('/api/lm/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ dismissed_banners: [] })
            });
        } catch (e) {
            console.error('Failed to clear dismissed banners on backend:', e);
        }
        
        location.reload();
    }

    /**
     * Register a cache health warning banner
     * @param {Object} healthData - Health data from WebSocket
     */
    registerCacheHealthBanner(healthData) {
        if (!healthData || healthData.status === 'healthy') {
            return;
        }

        // Remove existing cache health banner if any
        this.removeBannerElement(CACHE_HEALTH_BANNER_ID);

        const isCorrupted = healthData.status === 'corrupted';
        const titleKey = isCorrupted
            ? 'banners.cacheHealth.corrupted.title'
            : 'banners.cacheHealth.degraded.title';
        const defaultTitle = isCorrupted
            ? 'Cache Corruption Detected'
            : 'Cache Issues Detected';

        const title = translate(titleKey, {}, defaultTitle);

        const contentKey = 'banners.cacheHealth.content';
        const defaultContent = 'Found {invalid} of {total} cache entries are invalid ({rate}). This may cause missing models or errors. Rebuilding the cache is recommended.';
        const content = translate(contentKey, {
            invalid: healthData.details?.invalid || 0,
            total: healthData.details?.total || 0,
            rate: healthData.details?.corruption_rate || '0%'
        }, defaultContent);

        this.registerBanner(CACHE_HEALTH_BANNER_ID, {
            id: CACHE_HEALTH_BANNER_ID,
            title: title,
            content: content,
            pageType: healthData.pageType,
            actions: [
                {
                    text: translate('banners.cacheHealth.rebuildCache', {}, 'Rebuild Cache'),
                    icon: 'fas fa-sync-alt',
                    action: 'rebuild-cache',
                    type: 'primary'
                },
                {
                    text: translate('banners.cacheHealth.dismiss', {}, 'Dismiss'),
                    icon: 'fas fa-times',
                    action: 'dismiss',
                    type: 'secondary'
                }
            ],
            dismissible: true,
            priority: 10, // High priority
            onRegister: (bannerElement) => {
                // Attach click handlers for actions
                const rebuildBtn = bannerElement.querySelector('[data-action="rebuild-cache"]');
                const dismissBtn = bannerElement.querySelector('[data-action="dismiss"]');

                if (rebuildBtn) {
                    rebuildBtn.addEventListener('click', (e) => {
                        e.preventDefault();
                        this.handleRebuildCache(bannerElement, healthData.pageType);
                    });
                }

                if (dismissBtn) {
                    dismissBtn.addEventListener('click', (e) => {
                        e.preventDefault();
                        this.dismissBanner(CACHE_HEALTH_BANNER_ID);
                    });
                }
            }
        });
    }

    /**
     * Handle rebuild cache action from banner
     * @param {HTMLElement} bannerElement - The banner element
     * @param {string} pageType - The page type (loras, checkpoints, embeddings)
     */
    async handleRebuildCache(bannerElement, pageType) {
        const currentPageType = pageType || this.getCurrentPageType();

        try {
            const apiClient = getModelApiClient(currentPageType);

            // Update banner to show rebuilding status
            const actionsContainer = bannerElement.querySelector('.banner-actions');
            if (actionsContainer) {
                actionsContainer.innerHTML = `
                    <span class="banner-loading">
                        <i class="fas fa-spinner fa-spin"></i>
                        <span>${translate('banners.cacheHealth.rebuilding', {}, 'Rebuilding cache...')}</span>
                    </span>
                `;
            }

            await apiClient.refreshModels(true);

            // Remove banner on success without marking as dismissed
            this.removeBannerElement(CACHE_HEALTH_BANNER_ID);
        } catch (error) {
            console.error('Cache rebuild failed:', error);

            const actionsContainer = bannerElement.querySelector('.banner-actions');
            if (actionsContainer) {
                actionsContainer.innerHTML = `
                    <span class="banner-error">
                        <i class="fas fa-exclamation-triangle"></i>
                        <span>${translate('banners.cacheHealth.rebuildFailed', {}, 'Rebuild failed. Please try again.')}</span>
                    </span>
                    <a href="#" class="banner-action banner-action-primary" data-action="rebuild-cache">
                        <i class="fas fa-sync-alt"></i>
                        <span>${translate('banners.cacheHealth.retry', {}, 'Retry')}</span>
                    </a>
                `;

                // Re-attach click handler
                const retryBtn = actionsContainer.querySelector('[data-action="rebuild-cache"]');
                if (retryBtn) {
                    retryBtn.addEventListener('click', (e) => {
                        e.preventDefault();
                        this.handleRebuildCache(bannerElement, pageType);
                    });
                }
            }
        }
    }

    /**
     * Get the current page type from the URL
     * @returns {string} Page type (loras, checkpoints, embeddings, other, recipes)
     */
    getCurrentPageType() {
        const path = window.location.pathname;
        if (path.includes('/checkpoints')) return 'checkpoints';
        if (path.includes('/embeddings')) return 'embeddings';
        if (path.includes('/other')) return 'other';
        if (path.includes('/workflows')) return 'workflows';
        if (path.includes('/recipes')) return 'recipes';
        return 'loras';
    }

    /**
     * Get the rebuild cache endpoint for the given page type
     * @param {string} pageType - The page type
     * @returns {string} The API endpoint URL
     */
    getRebuildEndpoint(pageType) {
        const endpoints = {
            'loras': '/api/lm/loras/reload?rebuild=true',
            'checkpoints': '/api/lm/checkpoints/reload?rebuild=true',
            'embeddings': '/api/lm/embeddings/reload?rebuild=true',
            'other': '/api/lm/other/reload?rebuild=true',
            'workflows': '/api/lm/workflows/reload?rebuild=true'
        };
        return endpoints[pageType] || endpoints['loras'];
    }

    /**
     * Remove a banner element from DOM without marking as dismissed
     * @param {string} bannerId - Banner ID to remove
     */
    removeBannerElement(bannerId) {
        // Also remove from banners map
        this.banners.delete(bannerId);

        const bannerElement = document.querySelector(`[data-banner-id="${bannerId}"]`);
        if (bannerElement) {
            bannerElement.style.animation = 'banner-slide-up 0.3s ease-in-out forwards';
            setTimeout(() => {
                this.renderCurrentBanner();
            }, 300);
        } else {
            this.renderCurrentBanner();
        }
    }

    prepareCommunitySupportBanner() {
        if (this.isBannerDismissed(COMMUNITY_SUPPORT_BANNER_ID)) {
            return;
        }

        const now = Date.now();
        let firstSeenAt = getStorageItem(COMMUNITY_SUPPORT_FIRST_SEEN_AT_KEY, null);

        if (typeof firstSeenAt !== 'number') {
            firstSeenAt = now;
            setStorageItem(COMMUNITY_SUPPORT_FIRST_SEEN_AT_KEY, firstSeenAt);
        }

        const availableAt = firstSeenAt + COMMUNITY_SUPPORT_BANNER_DELAY_MS;
        
        if (now >= availableAt) {
            this.registerCommunitySupportBanner();
        }
    }

    registerCommunitySupportBanner() {
        if (this.isBannerDismissed(COMMUNITY_SUPPORT_BANNER_ID)) {
            return;
        }

        // Determine support URL based on user language
        const currentLanguage = state.global.settings.language;
        const supportUrl = currentLanguage === 'zh-CN' ? AFDIAN_URL : KO_FI_URL;
        const tutorialUrl = currentLanguage === 'zh-CN' 
            ? 'https://github.com/willmiao/ComfyUI-Lora-Manager/wiki/Lora-Manager-%E6%B5%8F%E8%A7%88%E5%99%A8%E6%8F%92%E4%BB%B6' 
            : 'https://github.com/willmiao/ComfyUI-Lora-Manager/wiki/LoRA-Manager-Civitai-Extension-(Chrome-Extension)';

        this.registerBanner(COMMUNITY_SUPPORT_BANNER_ID, {
            id: COMMUNITY_SUPPORT_BANNER_ID,
            title: translate(
                'banners.communitySupport.title',
                {},
                'Keep LoRA Manager Thriving with Your Support ❤️'
            ),
            content: translate(
                'banners.communitySupport.content',
                {},
                'LoRA Manager is a passion project maintained full-time by a solo developer. Your support on Ko-fi helps cover development costs, keeps new updates coming, and unlocks a license key for the LM Civitai Extension as a thank-you gift. Every contribution truly makes a difference.'
            ),
            actions: [
                {
                    text: translate(
                        'banners.communitySupport.supportCta',
                        {},
                        'Support on Ko-fi'
                    ),
                    icon: 'fas fa-heart',
                    url: supportUrl,
                    type: 'primary'
                },
                {
                    text: translate(
                        'banners.communitySupport.learnMore',
                        {},
                        'LM Civitai Extension Tutorial'
                    ),
                    icon: 'fas fa-book',
                    url: tutorialUrl,
                    type: 'tertiary'
                }
            ],
            dismissible: true,
            priority: 2
        });

        this.updateContainerVisibility();
    }

    /**
     * Announce the opt-in Other Models management to users who have not turned
     * it on yet. Dismissal is persisted through the shared dismissed_banners
     * setting, so users who are not interested are not nagged again.
     */
    prepareOtherModelsBanner() {
        if (state.global.settings.enable_other_models) {
            return;
        }
        // Only announce when the host can actually resolve other-model folders.
        // Standalone installs only know the folder_paths keys present in
        // settings.json, so announcing there would land the user on an empty
        // page. `=== false` (not falsy) keeps older payloads working.
        if (state.global.settings.other_models_paths_available === false) {
            return;
        }
        if (this.isBannerDismissed(OTHER_MODELS_BANNER_ID)) {
            return;
        }

        this.registerBanner(OTHER_MODELS_BANNER_ID, {
            id: OTHER_MODELS_BANNER_ID,
            title: translate(
                'banners.otherModels.title',
                {},
                'Other Models Management is available'
            ),
            content: translate(
                'banners.otherModels.content',
                {},
                'Scan and manage VAE, upscaler, text encoder and CLIP vision files — and download them from CivitAI — from one dedicated page.'
            ),
            actions: [
                {
                    text: translate(
                        'banners.otherModels.enable',
                        {},
                        'Enable Other Models'
                    ),
                    icon: 'fas fa-shapes',
                    type: 'primary',
                    action: 'enable-other-models'
                },
                {
                    text: translate(
                        'banners.otherModels.openSettings',
                        {},
                        'Open Settings'
                    ),
                    icon: 'fas fa-cog',
                    type: 'secondary',
                    action: 'open-other-models-settings'
                }
            ],
            dismissible: true,
            priority: 0,
            onRegister: (bannerElement) => {
                const enableButton = bannerElement.querySelector(
                    '.banner-action[data-action="enable-other-models"]'
                );
                if (enableButton) {
                    enableButton.addEventListener('click', (event) => {
                        event.preventDefault();
                        enableOtherModels().catch((error) => {
                            console.error('Failed to enable Other Models:', error);
                        });
                    });
                }

                const settingsButton = bannerElement.querySelector(
                    '.banner-action[data-action="open-other-models-settings"]'
                );
                if (settingsButton) {
                    settingsButton.addEventListener('click', (event) => {
                        event.preventDefault();
                        openOtherModelsSettings();
                    });
                }
            }
        });

        this.updateContainerVisibility();
    }

    /**
     * Drop the Other Models announcement once the feature is enabled.
     * Dismissal is deliberately NOT persisted, so the announcement can come
     * back if the user switches the feature off again.
     */
    removeOtherModelsAnnouncement() {
        this.removeBannerElement(OTHER_MODELS_BANNER_ID);
    }

    /**
     * One-shot prompt offered after the first library scan: fetch metadata
     * for every scanned model so a fresh install goes from grey placeholder
     * cards to an illustrated library in one click.
     *
     * Registered only from the showPromos branch, which already requires the
     * onboarding tour to be finished/skipped and the first-run/init pages to
     * be gone — so this banner never competes with the onboarding flow.
     */
    async prepareBulkFetchPromptBanner() {
        if (!state.global.settings.bulk_fetch_prompt_pending) {
            return;
        }
        if (this.isBannerDismissed(BULK_FETCH_PROMPT_BANNER_ID)) {
            return;
        }
        const pageType = this.getCurrentPageType();
        if (pageType === 'recipes') {
            return; // no bulk metadata fetch on the recipes page
        }

        let count = 0;
        try {
            const response = await fetch('/api/lm/metadata-fetch-candidates');
            const data = await response.json();
            count = (data && data.success && data.counts && data.counts[pageType]) || 0;
        } catch (e) {
            console.debug('Failed to fetch metadata fetch candidates:', e);
            return;
        }
        if (!count) {
            // Keep the pending flag: another page type may still have
            // candidates, so the prompt can appear there instead.
            return;
        }

        this.registerBanner(BULK_FETCH_PROMPT_BANNER_ID, {
            id: BULK_FETCH_PROMPT_BANNER_ID,
            title: translate(
                'banners.bulkFetchPrompt.title',
                {},
                'Bring Your Library to Life'
            ),
            content: translate(
                'banners.bulkFetchPrompt.content',
                { count },
                `Your first scan found ${count} models without metadata. Fetch their info from CivitAI to get preview images, descriptions, and trigger words.`
            ),
            actions: [
                {
                    text: translate(
                        'banners.bulkFetchPrompt.fetch',
                        {},
                        'Fetch Metadata'
                    ),
                    icon: 'fas fa-cloud-download-alt',
                    action: 'bulk-fetch-metadata',
                    type: 'primary'
                },
                {
                    text: translate(
                        'banners.bulkFetchPrompt.later',
                        {},
                        'Maybe Later'
                    ),
                    icon: 'fas fa-times',
                    action: 'dismiss',
                    type: 'secondary'
                }
            ],
            dismissible: true,
            // Above the promotional banners (extension/community/other-models),
            // below alert-style banners like the cache health warning.
            priority: 3,
            onRegister: (bannerElement) => {
                const fetchButton = bannerElement.querySelector(
                    '[data-action="bulk-fetch-metadata"]'
                );
                if (fetchButton) {
                    fetchButton.addEventListener('click', (event) => {
                        event.preventDefault();
                        this.handleBulkFetchPrompt(pageType).catch((error) => {
                            console.error('Bulk metadata fetch failed:', error);
                        });
                    });
                }

                const laterButton = bannerElement.querySelector('[data-action="dismiss"]');
                if (laterButton) {
                    laterButton.addEventListener('click', (event) => {
                        event.preventDefault();
                        this.dismissBanner(BULK_FETCH_PROMPT_BANNER_ID);
                    });
                }
            }
        });

        // One-shot: once displayed, clear the backend flag so the prompt does
        // not reappear on the next page load regardless of how it is closed.
        this.clearBulkFetchPromptFlag();
    }

    clearBulkFetchPromptFlag() {
        if (state.global.settings) {
            state.global.settings.bulk_fetch_prompt_pending = false;
        }
        fetch('/api/lm/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bulk_fetch_prompt_pending: false })
        }).catch((e) => {
            console.debug('Failed to clear the bulk fetch prompt flag:', e);
        });
    }

    async handleBulkFetchPrompt(pageType) {
        await this.dismissBanner(BULK_FETCH_PROMPT_BANNER_ID);
        const apiClient = getModelApiClient(pageType);
        await apiClient.fetchCivitaiMetadata();
    }

    initializeCommunitySupportState() {
        const storedVersion = getStorageItem(COMMUNITY_SUPPORT_VERSION_KEY, null);

        if (storedVersion === COMMUNITY_SUPPORT_STATE_VERSION) {
            return;
        }

        setStorageItem(COMMUNITY_SUPPORT_VERSION_KEY, COMMUNITY_SUPPORT_STATE_VERSION);
        setStorageItem(COMMUNITY_SUPPORT_FIRST_SEEN_AT_KEY, Date.now());
    }

    loadBannerHistory() {
        const stored = getStorageItem(BANNER_HISTORY_KEY, []);
        if (!Array.isArray(stored)) {
            return [];
        }

        return stored.slice(0, BANNER_HISTORY_LIMIT).map(entry => ({
            ...entry,
            timestamp: typeof entry.timestamp === 'number' ? entry.timestamp : Date.now(),
            dismissedAt: typeof entry.dismissedAt === 'number' ? entry.dismissedAt : null,
            actions: Array.isArray(entry.actions) ? entry.actions : []
        }));
    }

    loadBannerHistoryViewedAt() {
        const stored = getStorageItem(BANNER_HISTORY_VIEWED_AT_KEY, 0);
        return typeof stored === 'number' ? stored : 0;
    }

    saveBannerHistory() {
        setStorageItem(BANNER_HISTORY_KEY, this.recentHistory.slice(0, BANNER_HISTORY_LIMIT));
    }

    notifyBannerHistoryUpdated() {
        window.dispatchEvent(new CustomEvent('lm:banner-history-updated'));
    }

    recordBannerAppearance(banner) {
        if (!banner?.id || HISTORY_EXCLUDED_IDS.has(banner.id)) {
            return;
        }

        // Check if banner with this ID already exists in recent history
        // Only record if it's not already in history (prevents duplicates on page refresh)
        const existingEntry = this.recentHistory.find(entry => entry.id === banner.id);
        if (existingEntry) {
            return; // Banner already exists in history, don't add again
        }

        const sanitizedActions = Array.isArray(banner.actions)
            ? banner.actions.map(action => ({
                text: action.text,
                icon: action.icon,
                url: action.url || null,
                type: action.type || 'secondary'
            }))
            : [];

        const entry = {
            id: banner.id,
            title: banner.title,
            content: banner.content,
            actions: sanitizedActions,
            timestamp: Date.now(),
            dismissedAt: null
        };

        this.recentHistory.unshift(entry);
        if (this.recentHistory.length > BANNER_HISTORY_LIMIT) {
            this.recentHistory.length = BANNER_HISTORY_LIMIT;
        }

        this.saveBannerHistory();
        this.notifyBannerHistoryUpdated();
    }

    markBannerDismissed(bannerId) {
        if (!bannerId || HISTORY_EXCLUDED_IDS.has(bannerId)) {
            return;
        }

        for (const entry of this.recentHistory) {
            if (entry.id === bannerId && !entry.dismissedAt) {
                entry.dismissedAt = Date.now();
                break;
            }
        }

        this.saveBannerHistory();
        this.notifyBannerHistoryUpdated();
    }

    getRecentBanners() {
        return this.recentHistory.slice();
    }

    getUnreadBannerCount() {
        return this.recentHistory.filter(entry => entry.timestamp > this.bannerHistoryViewedAt).length;
    }

    markBannerHistoryViewed() {
        this.bannerHistoryViewedAt = Date.now();
        setStorageItem(BANNER_HISTORY_VIEWED_AT_KEY, this.bannerHistoryViewedAt);
        this.notifyBannerHistoryUpdated();
    }
}

// Create and export singleton instance
export const bannerService = new BannerService();

// Make it globally available
window.bannerService = bannerService;
