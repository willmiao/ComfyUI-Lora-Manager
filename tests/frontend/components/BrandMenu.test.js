import { beforeEach, describe, expect, it, vi } from 'vitest';
import { state } from '../../../static/js/state/index.js';
import { initBrandMenu, postWebuiUiMode } from '../../../static/js/components/BrandMenu.js';

vi.mock('../../../static/js/state/index.js', () => ({
    state: { global: { settings: {} } }
}));

function mountFixture(mode = 'legacy') {
    state.global.settings = { webui_ui_mode: mode };
    document.body.innerHTML = `
        <div class="brand-menu-root" id="brandMenuRoot">
          <button type="button" id="brandMenuTrigger" aria-haspopup="menu" aria-expanded="false" aria-controls="brandMenuPanel" aria-label="LoRA Manager">
            <img alt="" class="app-logo">
            <span class="app-title">LoRA Manager</span>
            <i class="fas fa-chevron-down brand-menu-caret" aria-hidden="true"></i>
          </button>
          <div class="brand-menu-panel" id="brandMenuPanel" role="menu" hidden>
            <button type="button" role="menuitemcheckbox" id="brandMenuUiSwitch" aria-checked="false">New UI</button>
            <button type="button" role="menuitem" id="brandMenuSettings">Settings</button>
          </div>
        </div>
        <span class="page-title">Checkpoints</span>
        <button type="button" id="outsideBtn">Outside</button>
    `;
    const deps = {
        fetchImpl: vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ success: true })
        }),
        navigate: vi.fn(),
        currentHref: () => 'http://localhost:3000/checkpoints?ui=legacy&folder=sub#top',
        openSettings: vi.fn(),
        showError: vi.fn()
    };
    const controller = initBrandMenu(deps);
    return {
        ...deps,
        controller,
        root: document.getElementById('brandMenuRoot'),
        trigger: document.getElementById('brandMenuTrigger'),
        panel: document.getElementById('brandMenuPanel'),
        switchBtn: document.getElementById('brandMenuUiSwitch'),
        settingsBtn: document.getElementById('brandMenuSettings')
    };
}

describe('BrandMenu (Classic quiet opt-in switcher)', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
    });

    it('syncs initial switch state and toggles menu open/close via trigger and outside click', () => {
        const ctx = mountFixture('next');
        expect(ctx.switchBtn.getAttribute('aria-checked')).toBe('true');
        expect(ctx.panel.hidden).toBe(true);

        ctx.trigger.click();
        expect(ctx.panel.hidden).toBe(false);
        expect(ctx.trigger.getAttribute('aria-expanded')).toBe('true');
        expect(ctx.root.classList.contains('open')).toBe(true);

        ctx.trigger.click();
        expect(ctx.panel.hidden).toBe(true);
        expect(ctx.trigger.getAttribute('aria-expanded')).toBe('false');

        ctx.trigger.click();
        document.getElementById('outsideBtn').click();
        expect(ctx.panel.hidden).toBe(true);
    });

    it('opens menu from the brand name inside the trigger without navigating, and leaves page title outside', () => {
        const ctx = mountFixture('legacy');
        ctx.trigger.querySelector('.app-title').click();
        expect(ctx.panel.hidden).toBe(false);
        expect(ctx.trigger.getAttribute('aria-expanded')).toBe('true');
        expect(ctx.navigate).not.toHaveBeenCalled();

        // Clicking the adjacent current-page label is outside the brand menu root and dismisses it.
        document.querySelector('.page-title').click();
        expect(ctx.panel.hidden).toBe(true);
    });

    it('supports ArrowUp/ArrowDown/Home/End keyboard navigation and Escape focus restore', () => {
        const ctx = mountFixture('legacy');
        ctx.trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(ctx.panel.hidden).toBe(false);
        expect(document.activeElement).toBe(ctx.switchBtn);

        ctx.panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(document.activeElement).toBe(ctx.settingsBtn);
        ctx.panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(document.activeElement).toBe(ctx.switchBtn);

        ctx.panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        expect(document.activeElement).toBe(ctx.settingsBtn);
        ctx.panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        expect(document.activeElement).toBe(ctx.switchBtn);

        ctx.panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(ctx.panel.hidden).toBe(true);
        expect(document.activeElement).toBe(ctx.trigger);
    });

    it('keeps switch at real state while POST is pending, then persists and navigates', async () => {
        const ctx = mountFixture('legacy');
        let resolveFetch;
        ctx.fetchImpl.mockImplementation(() => new Promise((resolve) => {
            resolveFetch = resolve;
        }));

        ctx.switchBtn.click();
        expect(ctx.switchBtn.getAttribute('aria-checked')).toBe('false');
        expect(ctx.switchBtn.disabled).toBe(true);
        expect(ctx.switchBtn.getAttribute('aria-busy')).toBe('true');

        resolveFetch({ ok: true, json: async () => ({ success: true }) });
        await vi.waitFor(() => expect(ctx.navigate).toHaveBeenCalledWith('/checkpoints'));

        expect(ctx.fetchImpl).toHaveBeenCalledWith('/api/lm/settings', expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ webui_ui_mode: 'next' })
        }));
        expect(ctx.switchBtn.getAttribute('aria-checked')).toBe('true');
        expect(state.global.settings.webui_ui_mode).toBe('next');
    });

    it('switches back to legacy from next via persistent POST', async () => {
        const ctx = mountFixture('next');
        ctx.switchBtn.click();
        await vi.waitFor(() => expect(ctx.navigate).toHaveBeenCalledWith('/checkpoints'));
        expect(ctx.fetchImpl).toHaveBeenCalledWith('/api/lm/settings', expect.objectContaining({
            body: JSON.stringify({ webui_ui_mode: 'legacy' })
        }));
    });

    it('restores switch state and reports error when switch POST fails', async () => {
        const ctx = mountFixture('legacy');
        ctx.fetchImpl.mockRejectedValueOnce(new Error('offline'));

        ctx.switchBtn.click();
        await vi.waitFor(() => expect(ctx.showError).toHaveBeenCalledWith('offline'));

        expect(ctx.navigate).not.toHaveBeenCalled();
        expect(ctx.switchBtn.disabled).toBe(false);
        expect(ctx.switchBtn.getAttribute('aria-busy')).toBeNull();
        expect(ctx.switchBtn.getAttribute('aria-checked')).toBe('false');
    });

    it('opens Settings without touching UI mode and rejects bad backend responses', async () => {
        const ctx = mountFixture('legacy');
        ctx.trigger.click();
        ctx.settingsBtn.click();
        expect(ctx.panel.hidden).toBe(true);
        expect(ctx.openSettings).toHaveBeenCalledTimes(1);
        expect(ctx.fetchImpl).not.toHaveBeenCalled();

        await expect(postWebuiUiMode('next', vi.fn().mockResolvedValue({
            ok: false,
            json: async () => ({ success: false, error: 'invalid mode' })
        }))).rejects.toThrow('invalid mode');
    });
});
