import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  MODEL_CARD_MODULE,
  STATE_MODULE,
  UI_HELPERS_MODULE,
  I18N_MODULE,
  API_FACTORY_MODULE,
  QUANTIZATION_EDITOR_MODULE,
  EVENT_MANAGER_MODULE,
} = vi.hoisted(() => ({
  MODEL_CARD_MODULE: new URL('../../../static/js/components/shared/ModelCard.js', import.meta.url).pathname,
  STATE_MODULE: new URL('../../../static/js/state/index.js', import.meta.url).pathname,
  UI_HELPERS_MODULE: new URL('../../../static/js/utils/uiHelpers.js', import.meta.url).pathname,
  I18N_MODULE: new URL('../../../static/js/utils/i18nHelpers.js', import.meta.url).pathname,
  API_FACTORY_MODULE: new URL('../../../static/js/api/modelApiFactory.js', import.meta.url).pathname,
  QUANTIZATION_EDITOR_MODULE: new URL('../../../static/js/components/shared/QuantizationEditor.js', import.meta.url).pathname,
  EVENT_MANAGER_MODULE: new URL('../../../static/js/utils/EventManager.js', import.meta.url).pathname,
}));

vi.mock(STATE_MODULE, () => ({
  state: {
    settings: {
      blur_mature_content: false,
      model_name_display: 'model_name',
    },
    global: {
      settings: {
        model_name_display: 'model_name',
        group_by_model: false,
        display_density: 'default',
        model_card_footer_action: 'example_images',
      },
    },
    pages: {
      checkpoints: {
        previewVersions: new Map(),
        sortBy: 'name',
      },
    },
    bulkMode: false,
    selectedModels: new Set(),
    selectedLoras: new Set(),
  },
  getCurrentPageState: vi.fn(() => ({
    sortBy: 'name',
    previewVersions: new Map(),
  })),
}));

vi.mock(UI_HELPERS_MODULE, () => ({
  showToast: vi.fn(),
  openCivitai: vi.fn(),
  openHuggingFace: vi.fn(),
  copyToClipboard: vi.fn(),
  copyLoraSyntax: vi.fn(),
  sendLoraToWorkflow: vi.fn(),
  sendEmbeddingToWorkflow: vi.fn(),
  openExampleImagesFolder: vi.fn(),
  buildLoraSyntax: vi.fn(),
  sendModelPathToWorkflow: vi.fn(),
}));

vi.mock(I18N_MODULE, () => ({
  translate: vi.fn((key, params, fallback) => {
    if (typeof fallback === 'string' && params && 'count' in params) {
      return `${params.count} versions`;
    }
    return typeof fallback === 'string' ? fallback : key;
  }),
}));

vi.mock(API_FACTORY_MODULE, () => ({
  getModelApiClient: vi.fn(() => ({})),
}));

vi.mock(QUANTIZATION_EDITOR_MODULE, () => ({
  openQuantizationEditor: vi.fn(),
}));

function createCheckpointModel(overrides = {}) {
  return {
    sha256: 'abc123',
    file_path: '/models/checkpoints/test_ckpt.safetensors',
    model_name: 'Test Checkpoint',
    file_name: 'test_ckpt',
    folder: '',
    modified: 1234567890,
    file_size: 1024,
    notes: '',
    base_model: 'SDXL 1.0',
    favorite: false,
    exclude: false,
    hf_url: '',
    update_available: false,
    skip_metadata_refresh: false,
    preview_url: '',
    preview_nsfw_level: 0,
    tags: [],
    civitai: { name: 'v2.0' },
    sub_type: 'checkpoint',
    ...overrides,
  };
}

describe('ModelCard legacy format badge', () => {
  it.each([[true, true], [false, false], [undefined, false]])(
    'reflects legacy_format=%s',
    async (legacy_format, shown) => {
      const { createModelCard } = await import(MODEL_CARD_MODULE);
      const card = createModelCard(createCheckpointModel({ legacy_format }), 'checkpoints');
      const badge = card.querySelector('.legacy-badge');
      expect(Boolean(badge)).toBe(shown);
      expect(card.dataset.legacy_format).toBe(String(shown));
      if (shown) {
        expect(badge.title).toContain('Legacy format:');
        expect(badge.title).toContain('weights_only=True');
        expect(badge.getAttribute('role')).toBe('img');
        expect(badge.getAttribute('aria-label')).toBe('Legacy format');
        expect(badge.querySelector('i.fa-exclamation-triangle')).toBeTruthy();
        expect(badge.textContent).toBe('');
        expect(badge.closest('.version-row')).toBeNull();
      }
    }
  );
});
