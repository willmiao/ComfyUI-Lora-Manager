/**
 * Tests for the LoRA widget's overflow menu.
 *
 * The header keeps only its primary actions (the strength drag handle and the
 * add button); the sweep, the thumbnail switch and the row-control toggles live
 * in the ⋯ menu, which also opens from the header's right-click. Sweep drops
 * the rows that are switched off and leaves everything else — strengths, order,
 * selection — alone.
 *
 * The widget mount mirrors ComfyUI's real addDOMWidget: `value` is wired to
 * options.getValue/setValue, and setValue() re-renders the list. The menu is
 * mounted on <body> and re-reads the settings when it opens, so a toggle can
 * rebuild the header underneath it without closing it.
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';

const { APP_MODULE, API_MODULE } = vi.hoisted(() => ({
  APP_MODULE: new URL('../../../scripts/app.js', import.meta.url).pathname,
  API_MODULE: new URL('../../../scripts/api.js', import.meta.url).pathname,
}));

const canvasMocks = vi.hoisted(() => ({
  emitBeforeChange: vi.fn(),
  emitAfterChange: vi.fn(),
}));

const registerExtensionMock = vi.hoisted(() => vi.fn());
const settingSetMock = vi.hoisted(() => vi.fn());
const settingState = vi.hoisted(() => ({ values: {} }));

vi.mock(APP_MODULE, () => ({
  app: {
    registerExtension: registerExtensionMock,
    graph: {},
    canvas: { ds: { scale: 1 }, ...canvasMocks },
    ui: { settings: { settingsById: {} } },
    extensionManager: {
      setting: {
        get: (id) => settingState.values[id],
        set: settingSetMock,
      },
    },
  },
}));

const { fetchApiMock } = vi.hoisted(() => ({ fetchApiMock: vi.fn() }));
vi.mock(API_MODULE, () => ({
  api: { fetchApi: fetchApiMock, addEventListener: vi.fn() },
}));

// The styles loader fetches the stylesheet over a relative URL, which jsdom's
// fetch cannot resolve; styles are irrelevant to the list contents under test.
vi.mock('../../../web/comfyui/lm_styles_loader.js', () => ({
  ensureLmStyles: () => {},
}));

import { addLorasWidget } from '../../../web/comfyui/loras_widget.js';
import { closeLorasWidgetMenu } from '../../../web/comfyui/loras_widget_menu.js';
import {
  getAvailableLoras,
  resetAvailableLorasCache,
} from '../../../web/comfyui/loras_widget_utils.js';

const flush = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
};

const settingsById = () => {
  const extension = registerExtensionMock.mock.calls
    .map(([registered]) => registered)
    .find((registered) => registered?.name === 'LoraManager.Settings');
  return Object.fromEntries((extension?.settings ?? []).map((setting) => [setting.id, setting]));
};

const respondWith = ({ loras = [] } = {}) => {
  fetchApiMock.mockImplementation(async (url) => {
    if (url === '/lm/loras/cycler-list') {
      return { ok: true, json: async () => ({ success: true, loras }) };
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
};

const mountWidget = async (entries) => {
  const node = {
    id: 1,
    comfyClass: 'Lora Stacker (LoraManager)',
    addDOMWidget(name, type, container, options) {
      const widget = {
        get value() {
          return options.getValue();
        },
        set value(nextValue) {
          options.setValue(nextValue);
        },
      };
      node.container = container;
      node.widget = widget;
      return widget;
    },
  };
  addLorasWidget(node, 'loras', { defaultVal: entries });
  document.body.appendChild(node.container);
  await getAvailableLoras();
  await flush();
  return node;
};

const entry = (name, active, strength = '1.00', extra = {}) => ({
  name,
  strength,
  active,
  ...extra,
});

const rows = (node) => [...node.container.querySelectorAll('.lm-lora-entry')];
const rowNames = (node) => rows(node).map((row) => row.dataset.loraName);
const headerLabel = (node) => node.container.querySelector('.lm-toggle-label');
const selectedNames = (node) =>
  rows(node)
    .filter((row) => row.dataset.selected === 'true')
    .map((row) => row.dataset.loraName);

const menuButton = (node) => node.container.querySelector('.lm-lora-widget-menu-button');
const openMenu = async (node) => {
  menuButton(node).click();
  await flush();
  const menu = document.querySelector('.lm-lora-widget-menu');
  expect(menu).not.toBeNull();
  return menu;
};
const menuItems = (menu) => [...menu.querySelectorAll('.lm-lora-menu-item')];
const menuItem = (menu, text) =>
  menuItems(menu).find((item) => item.textContent.trim() === text);

describe('addLorasWidget overflow menu', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    settingState.values = {};
    fetchApiMock.mockReset();
    canvasMocks.emitBeforeChange.mockReset();
    canvasMocks.emitAfterChange.mockReset();
    settingSetMock.mockReset();
    settingSetMock.mockImplementation(async (id, value) => {
      settingState.values[id] = value;
      settingsById()[id]?.onChange?.(value);
      return true;
    });
    resetAvailableLorasCache();
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    closeLorasWidgetMenu();
  });

  it('keeps only the primary actions in the header', async () => {
    respondWith();
    const node = await mountWidget([entry('a', true), entry('b', false)]);

    const actions = node.container.querySelector('.lm-loras-header-actions');
    const order = [...actions.children].map((el) => el.className.split(' ')[0]);
    expect(order).toEqual([
      'lm-lora-strength-drag-handle',
      'lm-lora-add-button',
      'lm-lora-widget-menu-button',
    ]);
    expect(node.container.querySelector('.lm-lora-thumbnail-button')).toBeNull();
    expect(node.container.querySelector('.lm-lora-sweep-button')).toBeNull();
  });

  it('keeps the add button and the menu in the empty state', async () => {
    respondWith();
    const node = await mountWidget([]);

    const actions = node.container.querySelector('.lm-loras-header-actions');
    const order = [...actions.children].map((el) => el.className.split(' ')[0]);
    expect(order).toEqual(['lm-lora-add-button', 'lm-lora-widget-menu-button']);
    expect(node.container.querySelector('.lm-lora-strength-drag-handle')).toBeNull();

    const menu = await openMenu(node);
    expect(menuItem(menu, 'Add LoRA…')).toBeTruthy();
  });

  it('opens from the ⋯ button with the actions and the row controls', async () => {
    respondWith();
    const node = await mountWidget([entry('a', true), entry('b', false)]);
    const menu = await openMenu(node);

    expect(menu.getAttribute('role')).toBe('menu');
    expect(menu.textContent).toContain('LoRA widget');
    expect(menuItem(menu, 'Add LoRA…')).toBeTruthy();
    expect(menuItem(menu, 'Show row thumbnails')).toBeTruthy();
    expect(menu.textContent).toContain('Row controls');
    for (const label of [
      'Strength steppers',
      'Strength curve button',
      'CLIP expand button',
      'Reorder handle',
      'Remove button',
    ]) {
      expect(menuItem(menu, label)).toBeTruthy();
    }
    expect(menuButton(node).getAttribute('aria-expanded')).toBe('true');
  });

  it('closes when the button is clicked again', async () => {
    respondWith();
    const node = await mountWidget([entry('a', true)]);
    await openMenu(node);

    menuButton(node).click();
    await flush();

    expect(document.querySelector('.lm-lora-widget-menu')).toBeNull();
    expect(menuButton(node).getAttribute('aria-expanded')).toBe('false');
  });

  it('opens the same menu from the header right-click', async () => {
    respondWith();
    const node = await mountWidget([entry('a', true)]);
    const header = node.container.querySelector('.lm-loras-header');

    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 60,
      clientY: 40,
    });
    header.dispatchEvent(event);
    await flush();

    expect(event.defaultPrevented).toBe(true);
    const menu = document.querySelector('.lm-lora-widget-menu');
    expect(menu).not.toBeNull();
    expect(menuItem(menu, 'Show row thumbnails')).toBeTruthy();
    closeLorasWidgetMenu();
  });

  it('closes on Escape and on an outside click', async () => {
    respondWith();
    const node = await mountWidget([entry('a', true)]);
    await openMenu(node);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.lm-lora-widget-menu')).toBeNull();

    await openMenu(node);
    document.body.click();
    await flush();
    expect(document.querySelector('.lm-lora-widget-menu')).toBeNull();
  });

  it('names the number of rows the sweep would remove', async () => {
    respondWith();
    const node = await mountWidget([
      entry('a', true),
      entry('b', false),
      entry('c', false),
    ]);

    let menu = await openMenu(node);
    expect(menuItem(menu, 'Remove 2 turned-off LoRAs')).toBeTruthy();
    closeLorasWidgetMenu();

    menu = await openMenu(node);
    expect(menuItem(menu, 'Remove 2 turned-off LoRAs').getAttribute('aria-disabled')).toBeNull();
    closeLorasWidgetMenu();
  });

  it('uses the singular for one row and disables the sweep when nothing is off', async () => {
    respondWith();
    const node = await mountWidget([entry('a', true), entry('b', false)]);
    let menu = await openMenu(node);
    expect(menuItem(menu, 'Remove 1 turned-off LoRA')).toBeTruthy();
    closeLorasWidgetMenu();

    const allOn = await mountWidget([entry('c', true)]);
    menu = await openMenu(allOn);
    const disabled = menuItem(menu, 'No turned-off LoRAs to remove');
    expect(disabled).toBeTruthy();
    expect(disabled.getAttribute('aria-disabled')).toBe('true');
  });

  it('removes the turned-off rows and keeps the enabled ones', async () => {
    respondWith();
    const node = await mountWidget([
      entry('keep_one', true, '0.80', { clipStrength: '0.70', expanded: true }),
      entry('drop_one', false, '1.20'),
      entry('keep_two', true, '1.00'),
      entry('drop_two', false, '0.50'),
    ]);
    const callback = vi.fn();
    node.widget.callback = callback;

    const menu = await openMenu(node);
    menuItem(menu, 'Remove 2 turned-off LoRAs').click();
    await flush();

    expect(node.widget.value.map((lora) => lora.name)).toEqual(['keep_one', 'keep_two']);
    // The enabled rows keep their strengths, clip strength, expansion and order
    expect(node.widget.value.map((lora) => lora.strength)).toEqual(['0.80', '1.00']);
    expect(node.widget.value[0]).toMatchObject({
      clipStrength: '0.70',
      expanded: true,
    });
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback.mock.calls[0][0].map((lora) => lora.name)).toEqual(['keep_one', 'keep_two']);
    expect(rowNames(node)).toEqual(['keep_one', 'keep_two']);
    expect(document.querySelector('.lm-lora-widget-menu')).toBeNull();
  });

  it('records the sweep as one undo transaction', async () => {
    respondWith();
    const node = await mountWidget([entry('a', true), entry('b', false)]);

    const menu = await openMenu(node);
    menuItem(menu, 'Remove 1 turned-off LoRA').click();
    await flush();

    expect(canvasMocks.emitBeforeChange).toHaveBeenCalledTimes(1);
    expect(canvasMocks.emitAfterChange).toHaveBeenCalledTimes(1);
    expect(canvasMocks.emitBeforeChange.mock.invocationCallOrder[0])
      .toBeLessThan(canvasMocks.emitAfterChange.mock.invocationCallOrder[0]);
    expect(rowNames(node)).toEqual(['a']);
  });

  it('leaves the row selection on a surviving row', async () => {
    respondWith();
    const node = await mountWidget([entry('keep', true), entry('drop', false)]);

    rows(node).find((row) => row.dataset.loraName === 'keep').click();
    expect(selectedNames(node)).toEqual(['keep']);

    const menu = await openMenu(node);
    menuItem(menu, 'Remove 1 turned-off LoRA').click();
    await flush();

    expect(selectedNames(node)).toEqual(['keep']);
  });

  it('clears the selection when the selected row is swept', async () => {
    respondWith();
    const node = await mountWidget([entry('keep', true), entry('drop', false)]);

    rows(node).find((row) => row.dataset.loraName === 'drop').click();
    expect(selectedNames(node)).toEqual(['drop']);

    const menu = await openMenu(node);
    menuItem(menu, 'Remove 1 turned-off LoRA').click();
    await flush();

    expect(rowNames(node)).toEqual(['keep']);
    expect(selectedNames(node)).toEqual([]);
  });

  it('treats a row with no active flag as off, like the row and the node do', async () => {
    respondWith();
    const node = await mountWidget([
      { name: 'legacy_entry', strength: '1.00' },
      entry('off_one', false),
    ]);

    expect(node.widget.value.find((lora) => lora.name === 'legacy_entry').active).toBeUndefined();
    expect(headerLabel(node).textContent).toBe('0/2 on');

    const menu = await openMenu(node);
    menuItem(menu, 'Remove 2 turned-off LoRAs').click();
    await flush();

    expect(node.widget.value).toEqual([]);
    expect(node.container.querySelector('.lm-lora-empty-state')).toBeTruthy();
  });

  it('sweeps everything after toggle-all off and leaves the empty state', async () => {
    respondWith();
    const node = await mountWidget([entry('a', true), entry('b', true)]);

    node.container.querySelector('.lm-toggle-container .lm-lora-toggle').click();
    expect(node.widget.value.every((lora) => !lora.active)).toBe(true);

    const menu = await openMenu(node);
    menuItem(menu, 'Remove 2 turned-off LoRAs').click();
    await flush();

    expect(node.widget.value).toEqual([]);
    expect(node.container.querySelector('.lm-lora-empty-state')).toBeTruthy();
  });

  it('toggles the row thumbnails from the menu', async () => {
    respondWith({ loras: [{ file_name: 'one' }] });
    const node = await mountWidget([entry('one')]);
    expect(node.container.querySelectorAll('.lm-lora-thumbnail')).toHaveLength(1);

    const menu = await openMenu(node);
    const item = menuItem(menu, 'Show row thumbnails');
    expect(item.getAttribute('aria-checked')).toBe('true');
    item.click();
    await flush();

    expect(settingSetMock).toHaveBeenCalledWith('loramanager.node_lora_thumbnails', false);
    expect(node.container.querySelectorAll('.lm-lora-thumbnail')).toHaveLength(0);
    // The menu stays open so several switches can be flipped in a row.
    expect(document.querySelector('.lm-lora-widget-menu')).not.toBeNull();
  });

  it('hides the row controls the menu switches off', async () => {
    respondWith();
    const node = await mountWidget([entry('a'), entry('b', true, '1.00', { expanded: true })]);
    const menu = await openMenu(node);

    menuItem(menu, 'Strength steppers').click();
    await flush();
    expect(settingSetMock).toHaveBeenCalledWith('loramanager.node_lora_show_strength_steppers', false);
    expect(node.container.querySelectorAll('.lm-lora-arrow')).toHaveLength(0);
    expect(node.container.querySelectorAll('.lm-lora-model-strength-input')).toHaveLength(2);

    menuItem(menu, 'CLIP expand button').click();
    await flush();
    expect(settingSetMock).toHaveBeenCalledWith('loramanager.node_lora_show_clip_expand', false);
    expect(node.container.querySelectorAll('.lm-lora-expand-button')).toHaveLength(0);
    // The expanded row renders collapsed, but its value keeps the state.
    expect(node.container.querySelectorAll('.lm-lora-clip-strength-input')).toHaveLength(0);
    expect(node.widget.value[1].expanded).toBe(true);

    menuItem(menu, 'CLIP expand button').click();
    await flush();
    expect(node.container.querySelectorAll('.lm-lora-clip-strength-input')).toHaveLength(1);
    expect(node.container.querySelector('.lm-lora-clip-strength-input').value).toBe('1.00');

    menuItem(menu, 'Strength curve button').click();
    await flush();
    expect(settingSetMock).toHaveBeenCalledWith('loramanager.node_lora_show_curve_button', false);
    expect(node.container.querySelectorAll('.lm-lora-curve-button')).toHaveLength(0);

    menuItem(menu, 'Reorder handle').click();
    await flush();
    expect(settingSetMock).toHaveBeenCalledWith('loramanager.node_lora_show_reorder_handle', false);
    expect(node.container.querySelectorAll('.lm-lora-drag-handle')).toHaveLength(0);
  });

  it('shows the remove button only when it is switched on, and removes with undo', async () => {
    respondWith();
    const node = await mountWidget([entry('a'), entry('b')]);
    expect(node.container.querySelector('.lm-lora-remove-button')).toBeNull();

    const menu = await openMenu(node);
    menuItem(menu, 'Remove button').click();
    await flush();

    expect(settingSetMock).toHaveBeenCalledWith('loramanager.node_lora_show_remove_button', true);
    expect(node.container.querySelectorAll('.lm-lora-remove-button')).toHaveLength(2);

    node.container.querySelector('.lm-lora-remove-button').click();
    await flush();

    expect(node.widget.value.map((lora) => lora.name)).toEqual(['b']);
    expect(canvasMocks.emitBeforeChange).toHaveBeenCalledTimes(1);
    expect(canvasMocks.emitAfterChange).toHaveBeenCalledTimes(1);
  });

  it('registers the row controls as settings with the expected defaults', async () => {
    respondWith();
    await mountWidget([entry('a')]);
    const settings = settingsById();

    expect(settings['loramanager.node_lora_show_strength_steppers'].defaultValue).toBe(true);
    expect(settings['loramanager.node_lora_show_curve_button'].defaultValue).toBe(true);
    expect(settings['loramanager.node_lora_show_clip_expand'].defaultValue).toBe(true);
    expect(settings['loramanager.node_lora_show_reorder_handle'].defaultValue).toBe(true);
    expect(settings['loramanager.node_lora_show_remove_button'].defaultValue).toBe(false);
    expect(settings['loramanager.node_lora_show_strength_steppers'].category)
      .toEqual([
        'LoRA Manager',
        'LoRA Widget',
        'Row Controls',
        'Show row strength steppers',
      ]);
  });
});
