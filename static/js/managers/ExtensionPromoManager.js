import { modalManager } from './ModalManager.js';
import { probeExtension } from '../utils/extensionReimportBridge.js';
import { translate } from '../utils/i18nHelpers.js';

const CHROME_WEB_STORE_URL = 'https://chromewebstore.google.com/detail/lm-civitai-extension/capigligggeijgmocnaflanlbghnamgm';
const KO_FI_URL = 'https://ko-fi.com/pixelpawsai';
const AFDIAN_URL = 'https://afdian.com/a/pixelpawsai';

export class ExtensionPromoManager {
    constructor() {
        this.initialized = false;
        this.probeRequestId = 0;
    }

    initialize() {
        if (this.initialized) return;

        document.querySelectorAll('[data-extension-promo-open]').forEach(button => {
            button.addEventListener('click', () => {
                this.open(button.dataset.extensionPromoOpen || 'unknown');
            });
        });

        this.initialized = true;
    }

    open(source = 'unknown') {
        if (!document.getElementById('extensionModal')) return;

        this.updateStoreLinks(source);
        this.prioritizeCurrentBrowser();
        this.renderChecking();
        modalManager.showModal('extensionModal');
        this.refreshStatus();
    }

    refreshStatus() {
        const requestId = ++this.probeRequestId;
        this.renderChecking();

        return probeExtension()
            .then(probe => {
                if (requestId === this.probeRequestId) {
                    this.renderStatus(probe);
                }
            })
            .catch(error => {
                console.debug('Failed to detect LM Civitai Extension:', error);
                if (requestId === this.probeRequestId) {
                    this.renderStatus(null);
                }
            });
    }

    renderChecking() {
        document.querySelectorAll('[data-extension-status]').forEach(badge => {
            badge.classList.remove('is-connected');
            badge.textContent = translate('extension.status.checking', {}, 'Checking...');
        });
    }

    renderStatus(probe) {
        let status = 'notDetected';
        if (probe?.supported && probe.licenseValid) {
            status = 'connected';
        } else if (probe?.supported) {
            status = 'licenseInactive';
        } else if (probe) {
            status = 'updateRequired';
        }

        const labels = {
            notDetected: translate(
                'extension.status.notDetected',
                {},
                'Not detected'
            ),
            connected: probe?.extensionVersion
                ? translate(
                    'extension.status.connectedVersion',
                    { version: probe.extensionVersion },
                    'Connected · v{version}'
                )
                : translate('extension.status.connected', {}, 'Connected'),
            licenseInactive: translate(
                'extension.status.licenseInactive',
                {},
                'Installed · Supporter license inactive'
            ),
            updateRequired: translate(
                'extension.status.updateRequired',
                {},
                'Extension update required'
            ),
        };

        document.querySelectorAll('[data-extension-status]').forEach(badge => {
            badge.classList.toggle('is-connected', status === 'connected');
            badge.textContent = labels[status];
        });

        const installed = status === 'connected' || status === 'licenseInactive';
        document.querySelectorAll('[data-extension-install-action]').forEach(action => {
            action.hidden = installed;
        });

        const guideAction = document.querySelector('[data-extension-guide-action]');
        if (guideAction) {
            guideAction.classList.toggle('primary-btn', installed);
            guideAction.classList.toggle('secondary-btn', !installed);
        }

        const supporterAction = document.querySelector('[data-extension-supporter-action]');
        if (supporterAction) {
            supporterAction.hidden = status !== 'licenseInactive';
            supporterAction.href = window.i18n?.getCurrentLocale?.() === 'zh-CN'
                ? AFDIAN_URL
                : KO_FI_URL;
        }
    }

    updateStoreLinks(source) {
        const normalizedSource = String(source).replace(/[^a-z0-9_]/gi, '_');
        const chromeUrl = new URL(CHROME_WEB_STORE_URL);
        chromeUrl.searchParams.set('utm_source', 'lora_manager');
        chromeUrl.searchParams.set('utm_medium', 'web_ui');
        chromeUrl.searchParams.set('utm_campaign', 'lm_civitai_extension');
        chromeUrl.searchParams.set('utm_content', normalizedSource);

        const chromeAction = document.querySelector('[data-extension-store-link="chrome"]');
        if (chromeAction) {
            chromeAction.href = chromeUrl.toString();
        }
    }

    prioritizeCurrentBrowser() {
        const isFirefox = /firefox/i.test(globalThis.navigator?.userAgent || '');
        const chromeAction = document.getElementById('extensionChromeAction');
        const firefoxAction = document.getElementById('extensionFirefoxAction');
        if (!chromeAction || !firefoxAction) return;

        chromeAction.classList.toggle('primary-btn', !isFirefox);
        chromeAction.classList.toggle('secondary-btn', isFirefox);
        firefoxAction.classList.toggle('primary-btn', isFirefox);
        firefoxAction.classList.toggle('secondary-btn', !isFirefox);
    }
}

export const extensionPromoManager = new ExtensionPromoManager();
