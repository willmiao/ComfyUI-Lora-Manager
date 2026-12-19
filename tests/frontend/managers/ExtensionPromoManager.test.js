import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../static/js/managers/ModalManager.js', () => ({
    modalManager: {
        showModal: vi.fn(),
    },
}));

vi.mock('../../../static/js/utils/extensionReimportBridge.js', () => ({
    probeExtension: vi.fn(),
}));

vi.mock('../../../static/js/utils/i18nHelpers.js', () => ({
    translate: vi.fn((key, params = {}, fallback) => Object.entries(params).reduce(
        (text, [name, value]) => text.replace(`{${name}}`, value),
        fallback || key
    )),
}));

import { modalManager } from '../../../static/js/managers/ModalManager.js';
import { ExtensionPromoManager } from '../../../static/js/managers/ExtensionPromoManager.js';
import { probeExtension } from '../../../static/js/utils/extensionReimportBridge.js';

function renderExtensionUi() {
    document.body.innerHTML = `
        <button id="aboutExtension" data-extension-promo-open="settings_about">About</button>
        <button id="supportExtension" data-extension-promo-open="support">Support</button>
        <div id="extensionModal">
            <span data-extension-status>Optional extension</span>
            <a id="extensionChromeAction" class="primary-btn" data-extension-store-link="chrome" data-extension-install-action>Chrome</a>
            <a id="extensionFirefoxAction" class="secondary-btn" data-extension-install-action>Firefox</a>
            <a id="extensionGuideAction" class="secondary-btn" data-extension-guide-action>Guide</a>
            <a id="extensionSupporterAction" class="secondary-btn" data-extension-supporter-action hidden>Supporter</a>
        </div>
        <span id="aboutStatus" data-extension-status>Optional extension</span>
    `;
}

describe('ExtensionPromoManager', () => {
    let manager;

    beforeEach(() => {
        vi.clearAllMocks();
        renderExtensionUi();
        window.i18n = { getCurrentLocale: vi.fn().mockReturnValue('en') };
        probeExtension.mockResolvedValue(null);
        manager = new ExtensionPromoManager();
        manager.initialize();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        delete window.i18n;
    });

    it('does not probe the extension during initialization', () => {
        expect(probeExtension).not.toHaveBeenCalled();
    });

    it.each([
        ['aboutExtension', 'settings_about'],
        ['supportExtension', 'support'],
    ])('opens the shared modal from %s and attributes the store visit', async (buttonId, source) => {
        document.getElementById(buttonId).click();

        await vi.waitFor(() => expect(probeExtension).toHaveBeenCalledTimes(1));
        expect(modalManager.showModal).toHaveBeenCalledWith('extensionModal');

        const chromeUrl = new URL(document.getElementById('extensionChromeAction').href);
        expect(chromeUrl.searchParams.get('utm_source')).toBe('lora_manager');
        expect(chromeUrl.searchParams.get('utm_medium')).toBe('web_ui');
        expect(chromeUrl.searchParams.get('utm_campaign')).toBe('lm_civitai_extension');
        expect(chromeUrl.searchParams.get('utm_content')).toBe(source);
    });

    it('shows install actions when no compatible extension is detected', async () => {
        manager.open('settings_about');

        await vi.waitFor(() => {
            expect(document.querySelector('[data-extension-status]').textContent).toBe('Not detected');
        });
        expect(document.getElementById('extensionChromeAction').hidden).toBe(false);
        expect(document.getElementById('extensionFirefoxAction').hidden).toBe(false);
        expect(document.getElementById('extensionGuideAction').classList.contains('secondary-btn')).toBe(true);
        expect(document.getElementById('extensionSupporterAction').hidden).toBe(true);
    });

    it('shows the connected version and replaces install actions with the guide', async () => {
        probeExtension.mockResolvedValue({
            supported: true,
            licenseValid: true,
            extensionVersion: '1.2.3',
        });

        manager.open('settings_about');

        await vi.waitFor(() => {
            expect(document.querySelector('[data-extension-status]').textContent).toBe('Connected · v1.2.3');
        });
        expect(document.querySelector('[data-extension-status]').classList.contains('is-connected')).toBe(true);
        expect(document.getElementById('extensionChromeAction').hidden).toBe(true);
        expect(document.getElementById('extensionFirefoxAction').hidden).toBe(true);
        expect(document.getElementById('extensionGuideAction').classList.contains('primary-btn')).toBe(true);
        expect(document.getElementById('extensionSupporterAction').hidden).toBe(true);
    });

    it('offers supporter options without an error state when the license is inactive', async () => {
        window.i18n.getCurrentLocale.mockReturnValue('zh-CN');
        probeExtension.mockResolvedValue({ supported: true, licenseValid: false });

        manager.open('support');

        await vi.waitFor(() => {
            expect(document.querySelector('[data-extension-status]').textContent).toBe('Installed · Supporter license inactive');
        });
        const supporterAction = document.getElementById('extensionSupporterAction');
        expect(document.querySelector('[data-extension-status]').classList.contains('is-connected')).toBe(false);
        expect(supporterAction.hidden).toBe(false);
        expect(supporterAction.href).toBe('https://afdian.com/a/pixelpawsai');
        expect(document.getElementById('extensionChromeAction').hidden).toBe(true);
        expect(document.getElementById('extensionGuideAction').classList.contains('primary-btn')).toBe(true);
    });

    it('keeps update actions available for an incompatible extension', async () => {
        probeExtension.mockResolvedValue({ supported: false, licenseValid: false });

        manager.open('settings_about');

        await vi.waitFor(() => {
            expect(document.querySelector('[data-extension-status]').textContent).toBe('Extension update required');
        });
        expect(document.getElementById('extensionChromeAction').hidden).toBe(false);
        expect(document.getElementById('extensionFirefoxAction').hidden).toBe(false);
        expect(document.getElementById('extensionSupporterAction').hidden).toBe(true);
    });

    it('prioritizes the Firefox install action in Firefox', () => {
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Firefox/133.0');

        manager.open('settings_about');

        expect(document.getElementById('extensionFirefoxAction').classList.contains('primary-btn')).toBe(true);
        expect(document.getElementById('extensionChromeAction').classList.contains('secondary-btn')).toBe(true);
    });
});
