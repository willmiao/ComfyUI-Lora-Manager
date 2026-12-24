import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { attachCardContextMenuButton } from '../../../static/js/utils/cardContextMenu.js';
import { initializeEventManagement } from '../../../static/js/utils/eventManagementInit.js';
import { eventManager } from '../../../static/js/utils/EventManager.js';
import { state } from '../../../static/js/state/index.js';

describe('card touch context-menu integration', () => {
  let card;
  let button;
  let pageMenu;
  let bulkMenu;

  beforeEach(() => {
    eventManager.cleanup();
    eventManager.setState('modalOpen', false);
    state.bulkMode = false;
    document.body.innerHTML = `
      <div class="page-content">
        <div class="model-card">
          <button type="button" data-card-context-menu></button>
        </div>
      </div>`;
    card = document.querySelector('.model-card');
    button = card.querySelector('[data-card-context-menu]');
    pageMenu = { showMenu: vi.fn(), hideMenu: vi.fn() };
    bulkMenu = { showMenu: vi.fn(), hideMenu: vi.fn() };
    window.pageContextMenu = pageMenu;
    window.bulkManager = { bulkContextMenu: bulkMenu };
    window.globalContextMenuInstance = { showMenu: vi.fn(), hideMenu: vi.fn() };

    attachCardContextMenuButton(card);
    initializeEventManagement();
  });

  afterEach(() => {
    eventManager.cleanup();
    state.bulkMode = false;
    delete window.pageContextMenu;
    delete window.bulkManager;
    delete window.globalContextMenuInstance;
    document.body.innerHTML = '';
  });

  it('opens the normal card menu without a second card click', () => {
    button.click();

    expect(pageMenu.showMenu).toHaveBeenCalledTimes(1);
    expect(pageMenu.showMenu).toHaveBeenCalledWith(0, 4, card);
    expect(bulkMenu.showMenu).not.toHaveBeenCalled();
  });

  it('opens the bulk menu for a selected card in bulk mode', () => {
    state.bulkMode = true;
    card.classList.add('selected');

    button.click();

    expect(bulkMenu.showMenu).toHaveBeenCalledTimes(1);
    expect(bulkMenu.showMenu).toHaveBeenCalledWith(0, 4, card);
    expect(pageMenu.showMenu).not.toHaveBeenCalled();
  });

  it('does not open a bulk menu for an unselected card', () => {
    state.bulkMode = true;

    button.click();

    expect(bulkMenu.showMenu).not.toHaveBeenCalled();
    expect(pageMenu.showMenu).not.toHaveBeenCalled();
  });
});
