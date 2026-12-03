import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { APP_MODULE, API_MODULE, PREVIEW_MODULE } = vi.hoisted(() => ({
  APP_MODULE: new URL('../../../scripts/app.js', import.meta.url).pathname,
  API_MODULE: new URL('../../../scripts/api.js', import.meta.url).pathname,
  PREVIEW_MODULE: new URL('../../../web/comfyui/preview_tooltip.js', import.meta.url).pathname,
}));

const { registerExtensionMock, settingSetMock, settingState, fetchApiMock, previewShowMock } = vi.hoisted(() => ({
  registerExtensionMock: vi.fn(),
  settingSetMock: vi.fn(),
  settingState: { thumbnails: undefined },
  fetchApiMock: vi.fn(),
  previewShowMock: vi.fn(),
}));

vi.mock(APP_MODULE, () => ({
  app: {
    registerExtension: registerExtensionMock,
    graph: {},
    canvas: { ds: { scale: 1 } },
    ui: { settings: { settingsById: {} } },
    extensionManager: {
      setting: {
        get: (id) => id === 'loramanager.node_lora_thumbnails' ? settingState.thumbnails : undefined,
        set: settingSetMock,
      },
    },
  },
}));

vi.mock(API_MODULE, () => ({
  api: { fetchApi: fetchApiMock, addEventListener: vi.fn() },
}));

vi.mock(PREVIEW_MODULE, async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    PreviewTooltip: class {
      show = previewShowMock;
      hide = vi.fn();
      cleanup = vi.fn();
    },
  };
});

vi.mock('../../../web/comfyui/lm_styles_loader.js', () => ({
  ensureLmStyles: () => {},
}));

import { addLorasWidget } from '../../../web/comfyui/loras_widget.js';
import { closeLorasWidgetMenu } from '../../../web/comfyui/loras_widget_menu.js';
import { clearLoraPreviewCache } from '../../../web/comfyui/loras_widget_preview.js';
import {
  getAvailableLoras,
  resetAvailableLorasCache,
} from '../../../web/comfyui/loras_widget_utils.js';

const flush = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
};

const thumbnailSetting = () => {
  const extension = registerExtensionMock.mock.calls
    .map(([registered]) => registered)
    .find((registered) => registered?.name === 'LoraManager.Settings');
  return extension?.settings.find((setting) => setting.id === 'loramanager.node_lora_thumbnails');
};

const respondWith = ({ loras = [], previews = {} } = {}) => {
  fetchApiMock.mockImplementation(async (url) => {
    if (url === '/lm/loras/cycler-list') {
      return { ok: true, json: async () => ({ success: true, loras }) };
    }
    if (url.startsWith('/lm/loras/preview-url?')) {
      const name = new URLSearchParams(url.split('?')[1]).get('name');
      if (previews[name] === null) {
        return { ok: false, json: async () => ({ success: false }) };
      }
      return {
        ok: true,
        json: async () => ({
          success: true,
          preview_url: previews[name] || `/previews/${encodeURIComponent(name)}.png`,
        }),
      };
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
};

const entry = (name, extra = {}) => ({
  name,
  strength: '1.00',
  clipStrength: '1.00',
  active: true,
  expanded: false,
  ...extra,
});

const mountWidget = async (entries, id = 1) => {
  const node = {
    id,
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

const previewRequests = () => fetchApiMock.mock.calls
  .map(([url]) => url)
  .filter((url) => url.startsWith('/lm/loras/preview-url?'));

describe('addLorasWidget row thumbnails', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    settingState.thumbnails = undefined;
    fetchApiMock.mockReset();
    previewShowMock.mockReset();
    previewShowMock.mockResolvedValue(undefined);
    settingSetMock.mockReset();
    settingSetMock.mockImplementation(async (id, value) => {
      if (id === 'loramanager.node_lora_thumbnails') {
        settingState.thumbnails = value;
        thumbnailSetting().onChange(value);
      }
    });
    resetAvailableLorasCache();
    clearLoraPreviewCache();
    delete globalThis.IntersectionObserver;
  });

  afterEach(() => {
    closeLorasWidgetMenu();
    vi.useRealTimers();
  });

  it('shows a small thumbnail before each name without changing the list layout', async () => {
    respondWith({ loras: [{ file_name: 'one' }, { file_name: 'two' }] });
    const node = await mountWidget([
      entry('one', { clipStrength: '0.60', expanded: true }),
      entry('two', { active: false }),
    ]);
    const firstRow = node.container.querySelector('.lm-lora-entry');
    const leftSection = firstRow.querySelector('.lm-lora-entry-left');

    expect(node.container.classList.contains('lm-loras-container--thumbnails')).toBe(true);
    expect(node.container.querySelectorAll('.lm-lora-thumbnail')).toHaveLength(2);
    expect(node.container.querySelectorAll('.lm-lora-thumbnail-media')).toHaveLength(2);
    expect(leftSection.querySelector('.lm-lora-thumbnail + .lm-lora-name-area .lm-lora-name')).not.toBeNull();
    expect(firstRow.querySelector('.lm-lora-clip-strength-input').value).toBe('0.60');
    expect(node.container.querySelector('.lm-lora-thumbnail-button')).toBeNull();
    expect(thumbnailSetting().defaultValue).toBe(true);
  });

  it('can disable thumbnails without loading preview data', async () => {
    settingState.thumbnails = false;
    respondWith({ loras: [{ file_name: 'one' }] });
    const node = await mountWidget([entry('one')]);

    expect(node.container.classList.contains('lm-loras-container--thumbnails')).toBe(false);
    expect(node.container.querySelector('.lm-lora-thumbnail')).toBeNull();
    expect(node.container.querySelector('.lm-lora-thumbnail-button')).toBeNull();
    expect(previewRequests()).toHaveLength(0);
  });

  it('persists the thumbnail switch from the widget menu without changing LoRA data', async () => {
    respondWith({ loras: [{ file_name: 'one' }] });
    const node = await mountWidget([entry('one')]);
    const before = node.widget.value;

    node.container.querySelector('.lm-lora-widget-menu-button').click();
    await flush();
    const item = [...document.querySelectorAll('.lm-lora-widget-menu .lm-lora-menu-item')]
      .find((el) => el.textContent.trim() === 'Show row thumbnails');
    expect(item.getAttribute('aria-checked')).toBe('true');
    item.click();
    await flush();

    expect(settingSetMock).toHaveBeenCalledWith('loramanager.node_lora_thumbnails', false);
    expect(node.container.querySelector('.lm-lora-thumbnail')).toBeNull();
    expect(node.widget.value).toEqual(before);

    settingState.thumbnails = true;
    thumbnailSetting().onChange(true);
    expect(node.container.querySelector('.lm-lora-thumbnail')).not.toBeNull();
    expect(node.widget.value).toEqual(before);
  });

  it('reuses cached preview URLs when editing rebuilds the rows', async () => {
    respondWith({ loras: [{ file_name: 'one' }, { file_name: 'two' }] });
    const node = await mountWidget([entry('one'), entry('two')]);
    expect(previewRequests()).toHaveLength(2);

    const input = node.container.querySelector('.lm-lora-model-strength-input');
    input.value = '0.75';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();

    expect(node.widget.value[0].strength).toBe('0.75');
    expect(node.container.querySelectorAll('.lm-lora-thumbnail-media')).toHaveLength(2);
    expect(previewRequests()).toHaveLength(2);
  });

  it('uses quiet placeholders for missing and preview-less LoRAs', async () => {
    respondWith({ loras: [{ file_name: 'known' }], previews: { known: null } });
    await getAvailableLoras();
    const node = await mountWidget([entry('known'), entry('missing')]);
    const placeholders = node.container.querySelectorAll('.lm-lora-thumbnail-placeholder');

    expect(placeholders).toHaveLength(2);
    expect([...placeholders].every((placeholder) => placeholder.textContent === '')).toBe(true);
    expect(node.container.querySelectorAll('.lm-lora-thumbnail-media')).toHaveLength(0);
    expect(previewRequests()).toHaveLength(1);
  });

  it('shows video thumbnails as paused metadata-only videos', async () => {
    respondWith({
      loras: [{ file_name: 'video' }],
      previews: { video: '/api/lm/previews?path=example.mp4&v=1' },
    });
    const node = await mountWidget([entry('video')]);
    const video = node.container.querySelector('video.lm-lora-thumbnail-media');

    expect(video).not.toBeNull();
    expect(video.autoplay).toBe(false);
    expect(video.muted).toBe(true);
    expect(video.preload).toBe('metadata');
  });

  it('opens the full preview when hovering the thumbnail', async () => {
    respondWith({ loras: [{ file_name: 'one' }] });
    const node = await mountWidget([entry('one')]);
    vi.useFakeTimers();

    node.container.querySelector('.lm-lora-thumbnail')
      .dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(400);

    expect(previewShowMock).toHaveBeenCalledOnce();
    expect(previewShowMock.mock.calls[0][0]).toBe('one');
  });
});
