/**
 * Tests for stepping a strength value from the keyboard and the stepper
 * buttons.
 *
 * ArrowUp/ArrowDown step the focused field; the `[<] [value] [>]` buttons step
 * the same value. Both write through the widget with the row's re-render
 * suppressed, which is what keeps the field focused while a key repeats —
 * the element identity assertion below is the part that would catch a
 * regression to a full rebuild.
 *
 * The wheel is deliberately not a stepping surface: the list's wheel hook runs
 * in the capture phase and consumes the event whenever the list can scroll.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

const { APP_MODULE, API_MODULE } = vi.hoisted(() => ({
  APP_MODULE: new URL('../../../scripts/app.js', import.meta.url).pathname,
  API_MODULE: new URL('../../../scripts/api.js', import.meta.url).pathname,
}));

vi.mock(APP_MODULE, () => ({
  app: {
    registerExtension: vi.fn(),
    graph: {},
    canvas: { ds: { scale: 1 } },
    ui: { settings: { settingsById: {} } },
    extensionManager: {
      setting: { get: () => undefined, set: vi.fn() },
    },
  },
}));

const { fetchApiMock } = vi.hoisted(() => ({ fetchApiMock: vi.fn() }));
vi.mock(API_MODULE, () => ({
  api: { fetchApi: fetchApiMock, addEventListener: vi.fn() },
}));

// The styles loader fetches the stylesheet over a relative URL, which jsdom's
// fetch cannot resolve; styles are irrelevant to the values under test.
vi.mock('../../../web/comfyui/lm_styles_loader.js', () => ({
  ensureLmStyles: () => {},
}));

import { addLorasWidget } from '../../../web/comfyui/loras_widget.js';
import {
  getAvailableLoras,
  resetAvailableLorasCache,
} from '../../../web/comfyui/loras_widget_utils.js';

const mountWidget = async (entries) => {
  fetchApiMock.mockImplementation(async (url) => {
    if (url === '/lm/loras/cycler-list') {
      return { ok: true, json: async () => ({ success: true, loras: [] }) };
    }
    throw new Error(`unexpected fetch: ${url}`);
  });

  const node = {
    id: 1,
    comfyClass: 'Lora Loader (LoraManager)',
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
  await new Promise((resolve) => setTimeout(resolve, 0));
  return node;
};

const keyDown = (key, init = {}) =>
  new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });

const modelInput = (node) =>
  node.container.querySelector('.lm-lora-model-strength-input');
const clipInput = (node) =>
  node.container.querySelector('.lm-lora-clip-strength-input');
const arrows = (node) => [...node.container.querySelectorAll('.lm-lora-arrow')];

describe('strength stepping', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    fetchApiMock.mockReset();
    resetAvailableLorasCache();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('steps the focused field with ArrowUp/ArrowDown and keeps the row in place', async () => {
    const node = await mountWidget([{ name: 'a', strength: '0.80', active: true }]);
    const input = modelInput(node);
    input.focus();
    expect(document.activeElement).toBe(input);

    input.dispatchEvent(keyDown('ArrowUp'));
    expect(input.value).toBe('0.85');
    expect(node.widget.value[0].strength).toBe('0.85');
    expect(modelInput(node)).toBe(input);

    input.dispatchEvent(keyDown('ArrowDown'));
    input.dispatchEvent(keyDown('ArrowDown'));
    expect(input.value).toBe('0.75');
    expect(node.widget.value[0].strength).toBe('0.75');
  });

  it('leaves modified arrow keys to text editing', async () => {
    const node = await mountWidget([{ name: 'a', strength: '0.80', active: true }]);
    const input = modelInput(node);
    input.focus();

    const event = keyDown('ArrowUp', { shiftKey: true });
    input.dispatchEvent(event);

    expect(input.value).toBe('0.80');
    expect(event.defaultPrevented).toBe(false);
  });

  it('does not select the row when a strength field takes focus', async () => {
    const node = await mountWidget([
      { name: 'first', strength: '1.00', active: true },
      { name: 'second', strength: '0.80', active: true },
    ]);
    const inputs = node.container.querySelectorAll('.lm-lora-model-strength-input');

    inputs[1].focus();

    expect(document.activeElement).toBe(inputs[1]);
    const selected = node.container.querySelectorAll('.lm-lora-entry[data-selected="true"]');
    expect(selected).toHaveLength(0);
  });

  it('does not move an existing row selection while the field is edited', async () => {
    const node = await mountWidget([
      { name: 'first', strength: '1.00', active: true },
      { name: 'second', strength: '0.80', active: true },
    ]);
    const rows = node.container.querySelectorAll('.lm-lora-entry');
    const inputs = node.container.querySelectorAll('.lm-lora-model-strength-input');

    rows[0].click();
    expect(rows[0].dataset.selected).toBe('true');

    inputs[1].focus();
    inputs[1].dispatchEvent(keyDown('ArrowUp'));

    const selected = [...node.container.querySelectorAll('.lm-lora-entry[data-selected="true"]')]
      .map((row) => row.dataset.loraName);
    expect(selected).toEqual(['first']);
    expect(inputs[1].value).toBe('0.85');
  });

  it('steps from the stepper buttons without rebuilding the row', async () => {
    const node = await mountWidget([{ name: 'a', strength: '0.80', active: true }]);
    const input = modelInput(node);

    node.container.querySelector('.lm-lora-arrow-right').click();
    expect(input.value).toBe('0.85');
    expect(node.widget.value[0].strength).toBe('0.85');
    expect(modelInput(node)).toBe(input);

    node.container.querySelector('.lm-lora-arrow-left').click();
    node.container.querySelector('.lm-lora-arrow-left').click();
    expect(input.value).toBe('0.75');
  });

  it('steps CLIP strength independently when the row is expanded', async () => {
    const node = await mountWidget([
      { name: 'a', strength: '1.00', clipStrength: '0.80', expanded: true, active: true },
    ]);
    const clip = clipInput(node);
    clip.focus();

    clip.dispatchEvent(keyDown('ArrowUp'));

    expect(node.widget.value[0].clipStrength).toBe('0.85');
    expect(node.widget.value[0].strength).toBe('1.00');
  });

  it('switches the stepper off while a curve owns the strength', async () => {
    const node = await mountWidget([
      { name: 'a', strength: '1.00', active: true, curve: true },
    ]);

    const [left, right] = arrows(node);
    expect(left.disabled).toBe(true);
    expect(right.disabled).toBe(true);
    expect(left.title).toBe('Model strength follows the curve');
    expect(node.container.querySelector('.lm-lora-curve-status')).toBeTruthy();
    expect(modelInput(node).hidden).toBe(true);
  });
});
