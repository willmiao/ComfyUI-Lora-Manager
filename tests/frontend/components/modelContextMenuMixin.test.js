import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { QUANTIZATION_EDITOR_MODULE } = vi.hoisted(() => ({
  QUANTIZATION_EDITOR_MODULE: new URL('../../../static/js/components/shared/QuantizationEditor.js', import.meta.url).pathname,
}));

vi.mock(QUANTIZATION_EDITOR_MODULE, () => ({
  openQuantizationEditor: vi.fn(),
}));

import { ModelContextMenuMixin } from '../../../static/js/components/ContextMenu/ModelContextMenuMixin.js';
import { openQuantizationEditor } from '../../../static/js/components/shared/QuantizationEditor.js';

describe('ModelContextMenuMixin.getModelTypePrefix', () => {
  it('maps every known model type to its API route prefix', () => {
    expect(ModelContextMenuMixin.getModelTypePrefix.call({ modelType: 'lora' })).toBe('loras');
    expect(ModelContextMenuMixin.getModelTypePrefix.call({ modelType: 'checkpoint' })).toBe('checkpoints');
    expect(ModelContextMenuMixin.getModelTypePrefix.call({ modelType: 'embedding' })).toBe('embeddings');
  });

  it('maps workflows to the workflows prefix', () => {
    expect(ModelContextMenuMixin.getModelTypePrefix.call({ modelType: 'workflow' })).toBe('workflows');
    // WorkflowContextMenu stores the plural page type.
    expect(ModelContextMenuMixin.getModelTypePrefix.call({ modelType: 'workflows' })).toBe('workflows');
  });

  it('falls back to the loras prefix for unknown types', () => {
    expect(ModelContextMenuMixin.getModelTypePrefix.call({ modelType: 'unknown' })).toBe('loras');
    expect(ModelContextMenuMixin.getModelTypePrefix.call({})).toBe('loras');
  });
});

describe('ModelContextMenuMixin.updateExcludeMenuItem', () => {
  function setupMenu(isExcludedView = false) {
    document.body.innerHTML = '<div id="menu"><div data-action="exclude"></div></div>';
    return { menu: document.getElementById('menu'), isExcludedView: () => isExcludedView };
  }

  it('excludes a model on model pages', () => {
    const context = { ...setupMenu(), modelType: 'lora' };
    ModelContextMenuMixin.updateExcludeMenuItem.call(context);

    const item = context.menu.querySelector('[data-action]');
    expect(item.dataset.action).toBe('exclude');
    expect(item.textContent).toContain('Exclude model');
  });
});

describe('ModelContextMenuMixin.updateEnrichMenuItem', () => {
  function setupMenu() {
    document.body.innerHTML = '<div id="menu"><div data-action="enrich-hf-llm"></div></div>';
    return { menu: document.getElementById('menu') };
  }

  function cardWith(dataset) {
    return { dataset };
  }

  it('enables enrichment for Hugging Face links', () => {
    const context = setupMenu();
    ModelContextMenuMixin.updateEnrichMenuItem.call(
      context,
      cardWith({ hf_url: 'https://huggingface.co/user/repo' })
    );

    const item = context.menu.querySelector('[data-action="enrich-hf-llm"]');
    expect(item.classList.contains('disabled')).toBe(false);
    expect(item.title).toBe('');
  });

  it('enables enrichment for ModelScope links', () => {
    const context = setupMenu();
    ModelContextMenuMixin.updateEnrichMenuItem.call(
      context,
      cardWith({
        source_platform: 'modelscope',
        source_url: 'https://modelscope.cn/models/user/repo',
      })
    );

    const item = context.menu.querySelector('[data-action="enrich-hf-llm"]');
    expect(item.classList.contains('disabled')).toBe(false);
  });

  it('disables enrichment for TensorArt and explains why', () => {
    const context = setupMenu();
    ModelContextMenuMixin.updateEnrichMenuItem.call(
      context,
      cardWith({
        source_platform: 'tensorart',
        source_url: 'https://tensor.art/models/827823520299086029',
      })
    );

    const item = context.menu.querySelector('[data-action="enrich-hf-llm"]');
    expect(item.classList.contains('disabled')).toBe(true);
    expect(item.title).toContain('TensorArt');
  });

  it('disables enrichment when no source is linked', () => {
    const context = setupMenu();
    ModelContextMenuMixin.updateEnrichMenuItem.call(context, cardWith({}));

    const item = context.menu.querySelector('[data-action="enrich-hf-llm"]');
    expect(item.classList.contains('disabled')).toBe(true);
    expect(item.title).toContain('Link this model to a model source');
  });
});

describe('ModelContextMenuMixin._renderSupportedSources', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    document.body.innerHTML = '<div id="hfSupportedSources">static fallback</div>';
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('renders the server-provided example URLs', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        { platform: 'huggingface', example_url: 'https://huggingface.co/user/repo' },
        { platform: 'modelscope', example_url: 'https://modelscope.cn/models/user/repo' },
        { platform: 'tensorart', example_url: 'https://tensor.art/models/123' },
      ],
    });

    await ModelContextMenuMixin._renderSupportedSources.call({});

    const html = document.getElementById('hfSupportedSources').innerHTML;
    expect(html).toContain('https://huggingface.co/user/repo');
    expect(html).toContain('https://modelscope.cn/models/user/repo');
    expect(html).toContain('https://tensor.art/models/123');
  });

  it('keeps the static fallback when the request fails', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('offline'));

    await ModelContextMenuMixin._renderSupportedSources.call({});

    expect(document.getElementById('hfSupportedSources').innerHTML).toBe('static fallback');
  });

  it('escapes markup from the server payload', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ example_url: '<img src=x onerror=alert(1)>' }],
    });

    await ModelContextMenuMixin._renderSupportedSources.call({});

    const html = document.getElementById('hfSupportedSources').innerHTML;
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });
});


describe('ModelContextMenuMixin precision editing', () => {
  beforeEach(() => {
    openQuantizationEditor.mockClear();
  });

  it('opens the shared precision editor for the right-clicked card', () => {
    const card = {
      dataset: { filepath: '/models/example.safetensors' },
      querySelector: vi.fn(() => null),
    };

    const handled = ModelContextMenuMixin.handleCommonMenuActions.call(
      { currentCard: card },
      'edit-precision'
    );

    expect(handled).toBe(true);
    expect(openQuantizationEditor).toHaveBeenCalledWith(card);
  });
});

describe('ModelContextMenuMixin.updateConvertLegacyMenuItem', () => {
  it.each([['true', ''], ['false', 'none'], [undefined, 'none']])(
    'shows the action only for legacy checkpoints (%s)',
    (legacyFormat, display) => {
      document.body.innerHTML = '<div id="menu"><div data-action="convert-legacy"></div></div>';
      const menu = document.getElementById('menu');
      ModelContextMenuMixin.updateConvertLegacyMenuItem.call(
        { menu },
        { dataset: { legacy_format: legacyFormat } }
      );
      expect(menu.firstElementChild.style.display).toBe(display);
    }
  );

  it('routes the menu action to the conversion', () => {
    const convertLegacyModel = vi.fn();
    const handled = ModelContextMenuMixin.handleCommonMenuActions.call(
      { convertLegacyModel, currentCard: { dataset: { filepath: '/m/up.pth' } } },
      'convert-legacy'
    );
    expect(handled).toBe(true);
    expect(convertLegacyModel).toHaveBeenCalledWith('/m/up.pth');
  });
});
