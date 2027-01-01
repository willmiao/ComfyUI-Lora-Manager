import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initBrandMenu, setUiModeCookie, switchUiMode } from '../../../static/js/components/BrandMenu.js';

function mountFixture() {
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
        navigate: vi.fn(),
        currentHref: () => 'http://localhost:3000/checkpoints?folder=sub#top',
        openSettings: vi.fn()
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
        document.cookie = 'lm_ui_mode=; path=/; max-age=0';
    });

    it('keeps the classic switch unchecked and toggles menu open/close via trigger and outside click', () => {
        const ctx = mountFixture();
        expect(ctx.switchBtn.getAttribute('aria-checked')).toBe('false');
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
        const ctx = mountFixture();
        ctx.trigger.querySelector('.app-title').click();
        expect(ctx.panel.hidden).toBe(false);
        expect(ctx.trigger.getAttribute('aria-expanded')).toBe('true');
        expect(ctx.navigate).not.toHaveBeenCalled();

        document.querySelector('.page-title').click();
        expect(ctx.panel.hidden).toBe(true);
    });

    it('supports ArrowUp/ArrowDown/Home/End keyboard navigation and Escape focus restore', () => {
        const ctx = mountFixture();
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

    it('writes the next cookie and reloads the current page when opting in', () => {
        const ctx = mountFixture();
        ctx.switchBtn.click();
        expect(document.cookie).toContain('lm_ui_mode=next');
        expect(ctx.navigate).toHaveBeenCalledWith('http://localhost:3000/checkpoints?folder=sub#top');
        expect(ctx.switchBtn.disabled).toBe(true);
        expect(ctx.switchBtn.getAttribute('aria-busy')).toBe('true');
    });

    it('rejects invalid modes in setUiModeCookie and opens Settings without touching UI mode', () => {
        expect(() => setUiModeCookie('bogus')).toThrow('Invalid UI mode');
        const ctx = mountFixture();
        ctx.trigger.click();
        ctx.settingsBtn.click();
        expect(ctx.panel.hidden).toBe(true);
        expect(ctx.openSettings).toHaveBeenCalledTimes(1);
        expect(document.cookie).not.toContain('lm_ui_mode=next');
    });

    it('persists the mode and reloads the current page through the shared helper', () => {
        const navigate = vi.fn();
        switchUiMode('next', {
            navigate,
            currentHref: () => 'http://localhost:3000/loras?sort=name'
        });
        expect(document.cookie).toContain('lm_ui_mode=next');
        expect(navigate).toHaveBeenCalledWith('http://localhost:3000/loras?sort=name');
    });
});
