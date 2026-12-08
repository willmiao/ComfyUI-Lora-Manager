import { describe, it, expect, vi } from 'vitest';

const {
  BASE_MODEL_API_MODULE,
  STATE_MODULE,
  UI_HELPERS_MODULE,
  I18N_MODULE,
  STORAGE_MODULE,
  API_CONFIG_MODULE,
  API_FACTORY_MODULE,
  SIDEBAR_MANAGER_MODULE,
} = vi.hoisted(() => ({
  BASE_MODEL_API_MODULE: new URL('../../../static/js/api/baseModelApi.js', import.meta.url).pathname,
  STATE_MODULE: new URL('../../../static/js/state/index.js', import.meta.url).pathname,
  UI_HELPERS_MODULE: new URL('../../../static/js/utils/uiHelpers.js', import.meta.url).pathname,
  I18N_MODULE: new URL('../../../static/js/utils/i18nHelpers.js', import.meta.url).pathname,
  STORAGE_MODULE: new URL('../../../static/js/utils/storageHelpers.js', import.meta.url).pathname,
  API_CONFIG_MODULE: new URL('../../../static/js/api/apiConfig.js', import.meta.url).pathname,
  API_FACTORY_MODULE: new URL('../../../static/js/api/modelApiFactory.js', import.meta.url).pathname,
  SIDEBAR_MANAGER_MODULE: new URL('../../../static/js/components/SidebarManager.js', import.meta.url).pathname,
}));

vi.mock(STATE_MODULE, () => ({
  state: { currentPageType: 'loras', global: { settings: { group_by_model: false } } },
  getCurrentPageState: vi.fn(() => ({})),
}));

vi.mock(UI_HELPERS_MODULE, () => ({
  showToast: vi.fn(),
}));

vi.mock(I18N_MODULE, () => ({
  translate: vi.fn((key) => key),
}));

vi.mock(STORAGE_MODULE, () => ({
  getStorageItem: vi.fn(),
  getSessionItem: vi.fn(() => null),
  removeSessionItem: vi.fn(),
  saveMapToStorage: vi.fn(),
}));

vi.mock(API_CONFIG_MODULE, () => ({
  getCompleteApiConfig: vi.fn(() => ({
    endpoints: {},
    config: { displayName: 'LoRA', singularName: 'LoRA' },
  })),
  getCurrentModelType: vi.fn(() => 'loras'),
  isValidModelType: vi.fn(() => true),
  DOWNLOAD_ENDPOINTS: {},
  HF_ENDPOINTS: {},
  MODEL_SOURCE_ENDPOINTS: {},
  WS_ENDPOINTS: {},
}));

vi.mock(API_FACTORY_MODULE, () => ({
  resetAndReload: vi.fn(),
}));

vi.mock(SIDEBAR_MANAGER_MODULE, () => ({
  sidebarManager: { refresh: vi.fn() },
}));

function makePageState(license) {
  return {
    activeFolder: null,
    filters: { license },
    searchOptions: {
      filename: true,
      modelname: true,
      tags: false,
      creator: false,
      recursive: true,
    },
  };
}

describe('BaseModelApiClient license filter params', () => {
  async function createClient() {
    const { BaseModelApiClient } = await import(BASE_MODEL_API_MODULE);
    class TestClient extends BaseModelApiClient {}
    return new TestClient('loras');
  }

  it('sends each advanced permission as its own license_permission param', async () => {
    const client = await createClient();
    const params = client._buildQueryParams({}, makePageState({
      sellModel: 'include',
      genServices: 'exclude',
      merges: 'include',
      mergeRelicense: 'exclude',
    }));

    expect(params.getAll('license_permission')).toEqual([
      'sellModel:include',
      'genServices:exclude',
      'merges:include',
      'mergeRelicense:exclude',
    ]);
  });

  it('keeps sending the legacy license params', async () => {
    const client = await createClient();
    const params = client._buildQueryParams({}, makePageState({
      noCredit: 'include',
      allowSelling: 'exclude',
    }));

    expect(params.get('credit_required')).toBe('false');
    expect(params.get('allow_selling_generated_content')).toBe('false');
    expect(params.getAll('license_permission')).toEqual([]);
  });

  it('ignores unknown states and keys', async () => {
    const client = await createClient();
    const params = client._buildQueryParams({}, makePageState({
      sellModel: 'none',
      bogus: 'include',
      merges: 'include',
    }));

    expect(params.getAll('license_permission')).toEqual(['merges:include']);
  });

  it('omits license_permission when no license filters are active', async () => {
    const client = await createClient();
    const params = client._buildQueryParams({}, makePageState(undefined));

    expect(params.has('license_permission')).toBe(false);
    expect(params.has('credit_required')).toBe(false);
  });
});
