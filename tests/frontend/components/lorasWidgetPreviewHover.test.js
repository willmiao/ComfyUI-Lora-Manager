/**
 * Tests for the row's preview-tooltip hover target.
 *
 * The tooltip belongs to the filename column, not to the filename's line: the
 * line box is only about half the row's height, so hovering inside the row
 * above or below the text used to do nothing. The column (`.lm-lora-name-area`)
 * is stretched over the whole row in `lm_styles.css` and carries the hover
 * handlers; the name element stays inside it so the label and its ellipsis are
 * untouched. Row height is a layout concern, so these tests pin the structure
 * and the trigger behaviour; the geometry itself is verified in a browser.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { APP_MODULE, API_MODULE, PREVIEW_TOOLTIP_MODULE } = vi.hoisted(() => ({
  APP_MODULE: new URL('../../../scripts/app.js', import.meta.url).pathname,
  API_MODULE: new URL('../../../scripts/api.js', import.meta.url).pathname,
  PREVIEW_TOOLTIP_MODULE: new URL('../../../web/comfyui/preview_tooltip.js', import.meta.url).pathname,
}));

vi.mock(APP_MODULE, () => ({
  app: {
    registerExtension: vi.fn(),
    graph: {},
    canvas: { ds: { scale: 1 } },
    ui: { settings: { settingsById: {} } },
    extensionManager: { setting: { get: () => undefined, set: vi.fn() } },
  },
}));

const { fetchApiMock, tooltipMock, PreviewTooltipMock } = vi.hoisted(() => {
  const instance = { show: vi.fn(async () => {}), hide: vi.fn(), cleanup: vi.fn() };
  return {
    fetchApiMock: vi.fn(),
    tooltipMock: instance,
    PreviewTooltipMock: vi.fn(() => instance),
  };
});

vi.mock(API_MODULE, () => ({
  api: { fetchApi: fetchApiMock, addEventListener: vi.fn() },
}));

// The styles loader fetches the stylesheet over a relative URL, which jsdom's
// fetch cannot resolve; styles are irrelevant to the DOM under test.
vi.mock('../../../web/comfyui/lm_styles_loader.js', () => ({
  ensureLmStyles: () => {},
}));

vi.mock(PREVIEW_TOOLTIP_MODULE, () => ({
  PreviewTooltip: PreviewTooltipMock,
  fetchModelPreviewData: vi.fn(async () => null),
}));

import { addLorasWidget } from '../../../web/comfyui/loras_widget.js';
import {
  getAvailableLoras,
  resetAvailableLorasCache,
} from '../../../web/comfyui/loras_widget_utils.js';

const respondWith = ({ loras = [] } = {}) => {
  fetchApiMock.mockImplementation(async (url) => {
    if (url === '/lm/loras/cycler-list') {
      return { ok: true, json: async () => ({ success: true, loras }) };
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
};

const entry = (name, extra = {}) => ({ name, strength: '1.00', active: true, ...extra });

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
  await new Promise((resolve) => setTimeout(resolve, 0));
  return node;
};

const rowFor = (node, name) =>
  [...node.container.querySelectorAll('.lm-lora-entry')]
    .find((row) => row.dataset.loraName === name);

describe('addLorasWidget preview tooltip hover', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    fetchApiMock.mockReset();
    resetAvailableLorasCache();
    PreviewTooltipMock.mockClear();
    tooltipMock.show.mockClear();
    tooltipMock.hide.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the filename inside a name column that spans the row', async () => {
    respondWith({ loras: [{ file_name: 'one' }] });
    const node = await mountWidget([entry('one')]);
    const row = rowFor(node, 'one');
    const column = row.querySelector('.lm-lora-entry-left > .lm-lora-name-area');

    expect(column).not.toBeNull();
    const nameEl = column.querySelector('.lm-lora-name');
    expect(nameEl.textContent).toBe('one');
  });

  it('anchors the preview at the name column after a hover delay', async () => {
    respondWith({ loras: [{ file_name: 'one' }] });
    const node = await mountWidget([entry('one')]);
    const column = rowFor(node, 'one').querySelector('.lm-lora-name-area');
    // The tooltip opens to the right of the column and level with its top, so
    // the column's full-row box is what the anchor has to describe.
    vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({
      left: 100, right: 200, top: 40, bottom: 76, width: 100, height: 36, x: 100, y: 40,
    });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    column.dispatchEvent(new MouseEvent('mouseenter'));
    expect(tooltipMock.show).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(400);
    expect(tooltipMock.show).toHaveBeenCalledWith('one', 200, 40);
  });

  it('cancels the preview when the pointer leaves the column first', async () => {
    respondWith({ loras: [{ file_name: 'one' }] });
    const node = await mountWidget([entry('one')]);
    const column = rowFor(node, 'one').querySelector('.lm-lora-name-area');

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    column.dispatchEvent(new MouseEvent('mouseenter'));
    column.dispatchEvent(new MouseEvent('mouseleave'));
    await vi.advanceTimersByTimeAsync(400);

    expect(tooltipMock.show).not.toHaveBeenCalled();
    expect(tooltipMock.hide).toHaveBeenCalled();
  });

  it('skips the preview for a LoRA that is missing from the library', async () => {
    respondWith({ loras: [{ file_name: 'one' }] });
    const node = await mountWidget([entry('one'), entry('ghost')]);
    const column = rowFor(node, 'ghost').querySelector('.lm-lora-name-area');

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    column.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(400);

    expect(tooltipMock.show).not.toHaveBeenCalled();
  });
});
