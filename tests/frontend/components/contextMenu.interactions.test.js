import { describe, it, beforeEach, afterEach, expect, vi } from 'vitest';

const showToastMock = vi.fn();
const showConfirmationModalMock = vi.fn();
const translateMock = vi.fn((key, params, fallback) => (typeof fallback === 'string' ? fallback : key));
const copyToClipboardMock = vi.fn();
const getNSFWLevelNameMock = vi.fn((level) => {
  if (level >= 16) return 'XXX';
  if (level >= 8) return 'X';
  if (level >= 4) return 'R';
  if (level >= 2) return 'PG13';
  if (level >= 1) return 'PG';
  return 'Unknown';
});
const copyLoraSyntaxMock = vi.fn();
const sendLoraToWorkflowMock = vi.fn();
const buildLoraSyntaxMock = vi.fn((fileName) => `lora:${fileName}`);
const openExampleImagesFolderMock = vi.fn();

const modalManagerMock = {
  showModal: vi.fn(),
  closeModal: vi.fn(),
  registerModal: vi.fn(),
  getModal: vi.fn(() => ({ element: { style: { display: 'none' } }, isOpen: false })),
  isAnyModalOpen: vi.fn(),
};

const loadingManagerStub = {
  showSimpleLoading: vi.fn(),
  hide: vi.fn(),
  show: vi.fn(),
  restoreProgressBar: vi.fn(),
};

const stateStub = {
  global: { settings: {}, loadingManager: loadingManagerStub },
  loadingManager: loadingManagerStub,
  virtualScroller: { updateSingleItem: vi.fn() },
};

const saveModelMetadataMock = vi.fn();
const downloadExampleImagesApiMock = vi.fn();
const replaceModelPreviewMock = vi.fn();
const refreshSingleModelMetadataMock = vi.fn();
const previewFilenameTemplateMock = vi.fn();
const applyFilenameTemplateMock = vi.fn();
const resetAndReloadMock = vi.fn();
const getCompleteApiConfigMock = vi.fn(() => ({
  config: { displayName: 'LoRA' },
  endpoints: {
    refreshUpdates: '/api/lm/loras/updates/refresh',
    fetchMissingLicenses: '/api/lm/loras/updates/fetch-missing-license',
  },
}));
const getCurrentModelTypeMock = vi.fn(() => 'loras');

const getModelApiClientMock = vi.fn(() => ({
  saveModelMetadata: saveModelMetadataMock,
  downloadExampleImages: downloadExampleImagesApiMock,
  replaceModelPreview: replaceModelPreviewMock,
  refreshSingleModelMetadata: refreshSingleModelMetadataMock,
  previewFilenameTemplate: previewFilenameTemplateMock,
  applyFilenameTemplate: applyFilenameTemplateMock,
}));

const updateRecipeMetadataMock = vi.fn(() => Promise.resolve({ success: true }));
const fetchRecipeDetailsMock = vi.fn();

vi.mock('../../../static/js/utils/uiHelpers.js', () => ({
  showToast: showToastMock,
  copyToClipboard: copyToClipboardMock,
  getNSFWLevelName: getNSFWLevelNameMock,
  copyLoraSyntax: copyLoraSyntaxMock,
  sendLoraToWorkflow: sendLoraToWorkflowMock,
  buildLoraSyntax: buildLoraSyntaxMock,
  openExampleImagesFolder: openExampleImagesFolderMock,
}));

vi.mock('../../../static/js/managers/ModalManager.js', () => ({
  modalManager: modalManagerMock,
}));

vi.mock('../../../static/js/utils/storageHelpers.js', () => ({
  setSessionItem: vi.fn(),
  removeSessionItem: vi.fn(),
  getSessionItem: vi.fn(),
  getStorageItem: vi.fn((key, defaultValue = null) => {
    const value = localStorage.getItem(`lora_manager_${key}`);
    if (value === null) {
      return defaultValue;
    }

    try {
      return JSON.parse(value);
    } catch (error) {
      return value;
    }
  }),
  setStorageItem: vi.fn((key, value) => {
    const prefixedKey = `lora_manager_${key}`;
    if (typeof value === 'object' && value !== null) {
      localStorage.setItem(prefixedKey, JSON.stringify(value));
    } else {
      localStorage.setItem(prefixedKey, value);
    }
  }),
}));

vi.mock('../../../static/js/api/modelApiFactory.js', () => ({
  getModelApiClient: getModelApiClientMock,
  resetAndReload: resetAndReloadMock,
}));

vi.mock('../../../static/js/api/apiConfig.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getCompleteApiConfig: getCompleteApiConfigMock,
    getCurrentModelType: getCurrentModelTypeMock,
  };
});

vi.mock('../../../static/js/state/index.js', () => ({
  state: stateStub,
}));

vi.mock('../../../static/js/utils/modalUtils.js', () => ({
  showExcludeModal: vi.fn(),
  showDeleteModal: vi.fn(),
  showConfirmationModal: showConfirmationModalMock,
}));

vi.mock('../../../static/js/managers/MoveManager.js', () => ({
  moveManager: { showMoveModal: vi.fn() },
}));

vi.mock('../../../static/js/api/recipeApi.js', () => ({
  fetchRecipeDetails: fetchRecipeDetailsMock,
  updateRecipeMetadata: updateRecipeMetadataMock,
}));

vi.mock('../../../static/js/utils/i18nHelpers.js', () => ({
  translate: translateMock,
}));

async function flushAsyncTasks() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function createGlobalFilenameTemplateMenu() {
  document.body.innerHTML = `
    <div id="globalContextMenu" class="context-menu">
      <div class="context-menu-item" data-action="apply-filename-template"></div>
    </div>
  `;
  const { GlobalContextMenu } = await import('../../../static/js/components/ContextMenu/GlobalContextMenu.js');
  return new GlobalContextMenu();
}

// The real RematchModalManager runs against the mocked modalManager; the
// global rematch menu action now opens the options dialog first and only
// starts once confirmOptions() is invoked (the user clicking Rematch).
async function getRematchModalManager() {
  const { rematchModalManager } = await import(
    '../../../static/js/managers/RematchModalManager.js'
  );
  return rematchModalManager;
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}

describe('Interaction-level regression coverage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
    stateStub.global.settings = {};
    saveModelMetadataMock.mockResolvedValue(undefined);
    downloadExampleImagesApiMock.mockResolvedValue(undefined);
    updateRecipeMetadataMock.mockResolvedValue({ success: true });
    fetchRecipeDetailsMock.mockResolvedValue(null);
    resetAndReloadMock.mockResolvedValue(undefined);
    previewFilenameTemplateMock.mockResolvedValue({
      summary: { total: 5, success: 2, skipped: 3, failures: 0 },
    });
    applyFilenameTemplateMock.mockResolvedValue(undefined);
    showConfirmationModalMock.mockResolvedValue(true);
    stateStub.virtualScroller.updateSingleItem.mockReset();
    getCompleteApiConfigMock.mockReturnValue({
      config: { displayName: 'LoRA' },
      endpoints: {
        refreshUpdates: '/api/lm/loras/updates/refresh',
        fetchMissingLicenses: '/api/lm/loras/updates/fetch-missing-license',
      },
    });
    getCurrentModelTypeMock.mockReturnValue('loras');
    translateMock.mockImplementation((key, params, fallback) => (typeof fallback === 'string' ? fallback : key));
    global.modalManager = modalManagerMock;
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({}),
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    delete window.exampleImagesManager;
    delete global.fetch;
    delete global.modalManager;
  });

  it('opens the NSFW selector from the LoRA context menu and persists the new rating', async () => {
    document.body.innerHTML = `
      <div id="loraContextMenu" class="context-menu">
        <div class="context-menu-item" data-action="set-nsfw"></div>
      </div>
      <div id="nsfwLevelSelector" class="nsfw-level-selector" style="display: none;">
        <div class="nsfw-level-header">
          <button class="close-nsfw-selector"></button>
        </div>
        <div class="nsfw-level-content">
          <div class="current-level"><span id="currentNSFWLevel"></span></div>
          <div class="nsfw-level-options">
            <button class="nsfw-level-btn" data-level="1"></button>
            <button class="nsfw-level-btn" data-level="4"></button>
          </div>
        </div>
      </div>
    `;

    const card = document.createElement('div');
    card.className = 'model-card';
    card.dataset.filepath = '/models/test.safetensors';
    card.dataset.meta = JSON.stringify({ preview_nsfw_level: 1 });
    document.body.appendChild(card);

    const { LoraContextMenu } = await import('../../../static/js/components/ContextMenu/LoraContextMenu.js');
    const helpers = await import('../../../static/js/utils/uiHelpers.js');
    expect(helpers.showToast).toBe(showToastMock);
    const contextMenu = new LoraContextMenu();

    contextMenu.showMenu(120, 140, card);

    const nsfwMenuItem = document.querySelector('#loraContextMenu .context-menu-item[data-action="set-nsfw"]');
    nsfwMenuItem.dispatchEvent(new Event('click', { bubbles: true }));

    const selector = document.getElementById('nsfwLevelSelector');
    expect(selector.style.display).toBe('block');
    expect(selector.dataset.cardPath).toBe('/models/test.safetensors');
    expect(document.getElementById('currentNSFWLevel').textContent).toBe('PG');

    const levelButton = selector.querySelector('.nsfw-level-btn[data-level="4"]');
    levelButton.dispatchEvent(new Event('click', { bubbles: true }));

    expect(saveModelMetadataMock).toHaveBeenCalledWith('/models/test.safetensors', { preview_nsfw_level: 4 });
    expect(saveModelMetadataMock).toHaveBeenCalledTimes(1);
    await saveModelMetadataMock.mock.results[0].value;
    await flushAsyncTasks();
    expect(selector.style.display).toBe('none');
    expect(document.getElementById('loraContextMenu').style.display).toBe('none');
  });

  it('wires recipe modal title editing to update metadata and UI state', async () => {
    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    const recipe = {
      id: 'recipe-1',
      file_path: '/recipes/test.json',
      title: 'Original Title',
      tags: ['tag1', 'tag2', 'tag3', 'tag4', 'tag5', 'tag6'],
      file_url: '',
      preview_url: '',
      source_path: '',
      gen_params: {
        prompt: 'Prompt text',
        negative_prompt: 'Negative prompt',
        steps: '30',
      },
      loras: [],
    };

    recipeModal.showRecipeDetails(recipe);
    await new Promise((resolve) => setTimeout(resolve, 60));
    await flushAsyncTasks();

    expect(modalManagerMock.showModal).toHaveBeenCalledWith('recipeModal', null, null, expect.any(Function));

    const editIcon = document.querySelector('#recipeModalTitle .edit-icon');
    editIcon.dispatchEvent(new Event('click', { bubbles: true }));

    const titleInput = document.querySelector('#recipeTitleEditor .title-input');
    titleInput.value = 'Updated Title';

    recipeModal.saveTitleEdit();

    expect(updateRecipeMetadataMock).toHaveBeenCalledWith(
      '/recipes/test.json',
      { title: 'Updated Title' },
      { listFilePath: '/recipes/test.json' }
    );
    expect(updateRecipeMetadataMock).toHaveBeenCalledTimes(1);
    await updateRecipeMetadataMock.mock.results[0].value;
    await flushAsyncTasks();

    const titleContainer = document.getElementById('recipeModalTitle');
    expect(titleContainer.querySelector('.content-text').textContent).toBe('Updated Title');
    expect(titleContainer.querySelector('#recipeTitleEditor').classList.contains('active')).toBe(false);
    expect(recipeModal.currentRecipe.title).toBe('Updated Title');
  });

  it('hydrates recipe source URL from the backend when opening the modal', async () => {
    fetchRecipeDetailsMock.mockResolvedValueOnce({
      id: 'recipe-4',
      file_path: '/recipes/source.json',
      title: 'Hydrated Recipe',
      source_path: 'https://example.com/source-url',
      gen_params: {
        prompt: 'hydrated prompt',
      },
      loras: [],
    });

    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-4',
      file_path: '/recipes/source.json',
      title: 'Cached Title',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: '',
      gen_params: {
        prompt: 'cached prompt',
      },
      loras: [],
    });

    await flushAsyncTasks();
    await flushAsyncTasks();

    expect(fetchRecipeDetailsMock).toHaveBeenCalledWith('recipe-4');
    expect(document.querySelector('.source-url-text').textContent).toBe('https://example.com/source-url');
    expect(recipeModal.currentRecipe.source_path).toBe('https://example.com/source-url');
    expect(recipeModal.filePath).toBe('/recipes/source.json');
  });

  it('drops stale cached preview URLs when hydration corrects only the recipe file path', async () => {
    const deferred = createDeferred();
    fetchRecipeDetailsMock.mockReturnValueOnce(deferred.promise);

    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-preview',
      file_path: '/recipes/original.webp',
      title: 'Preview Recipe',
      tags: [],
      file_url: '/loras_static/root1/preview/stale.webp',
      preview_url: '',
      source_path: '',
      gen_params: { prompt: 'cached prompt' },
      loras: [],
    });

    const previewBefore = document.getElementById('recipeModalImage');
    expect(previewBefore.getAttribute('src')).toContain('/loras_static/root1/preview/stale.webp');

    deferred.resolve({
      id: 'recipe-preview',
      file_path: '/recipes/moved.webp',
      title: 'Preview Recipe',
      source_path: '',
      gen_params: { prompt: 'cached prompt' },
      loras: [],
    });

    await flushAsyncTasks();

    const previewAfter = document.getElementById('recipeModalImage');
    expect(previewAfter.getAttribute('src')).toContain('/loras_static/root1/preview/moved.webp');
    expect(recipeModal.filePath).toBe('/recipes/moved.webp');
    expect(recipeModal.listFilePath).toBe('/recipes/original.webp');
  });

  it('keeps source URL controls when hydration switches preview media type', async () => {
    fetchRecipeDetailsMock.mockResolvedValueOnce({
      id: 'recipe-video',
      file_path: '/recipes/clip.mp4',
      title: 'Video Recipe',
      source_path: 'https://example.com/video-source',
      gen_params: { prompt: 'video prompt' },
      loras: [],
    });

    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-video',
      file_path: '/recipes/still.webp',
      title: 'Video Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: 'https://example.com/video-source',
      gen_params: { prompt: 'cached prompt' },
      loras: [],
    });

    await flushAsyncTasks();
    await flushAsyncTasks();

    expect(document.getElementById('recipeModalVideo')).not.toBeNull();
    expect(document.querySelector('.source-url-container')).not.toBeNull();
    expect(document.querySelector('.source-url-editor')).not.toBeNull();
    expect(document.querySelector('.source-url-text').textContent).toBe('https://example.com/video-source');
  });

  it('replaces source URL controls when reopening the modal', async () => {
    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-reopen-1',
      file_path: '/recipes/reopen-1.webp',
      title: 'First Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: 'https://example.com/first',
      gen_params: { prompt: 'first prompt' },
      loras: [],
    });

    recipeModal.showRecipeDetails({
      id: 'recipe-reopen-2',
      file_path: '/recipes/reopen-2.webp',
      title: 'Second Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: 'https://example.com/second',
      gen_params: { prompt: 'second prompt' },
      loras: [],
    });

    expect(document.querySelectorAll('.source-url-container')).toHaveLength(1);
    expect(document.querySelectorAll('.source-url-editor')).toHaveLength(1);
    expect(document.querySelector('.source-url-text').textContent).toBe('https://example.com/second');

    document.querySelector('.source-url-edit-btn').click();
    expect(document.querySelector('.source-url-input').value).toBe('https://example.com/second');
  });

  it('preserves local title tags and prompt edits when hydration resolves later', async () => {
    const deferred = createDeferred();
    fetchRecipeDetailsMock.mockReturnValueOnce(deferred.promise);

    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-5',
      file_path: '/recipes/editing.json',
      title: 'Cached Title',
      tags: ['cached-tag'],
      file_url: '',
      preview_url: '',
      source_path: '',
      gen_params: {
        prompt: 'cached prompt',
        negative_prompt: 'cached negative',
      },
      loras: [],
    });

    recipeModal.markFieldDirty('title');
    recipeModal.markFieldDirty('prompt');
    recipeModal.markFieldDirty('negative_prompt');

    document.querySelector('#recipeTitleEditor .title-input').value = 'Local Title';
    document.getElementById('recipePromptInput').value = 'local prompt';
    document.getElementById('recipeNegativePromptInput').value = 'local negative';

    deferred.resolve({
      id: 'recipe-5',
      file_path: '/recipes/editing.json',
      title: 'Hydrated Title',
      tags: ['hydrated-tag'],
      source_path: 'https://example.com/hydrated',
      gen_params: {
        prompt: 'hydrated prompt',
        negative_prompt: 'hydrated negative',
      },
      loras: [],
    });

    await flushAsyncTasks();
    await flushAsyncTasks();

    expect(document.querySelector('#recipeTitleEditor .title-input').value).toBe('Local Title');
    expect(document.getElementById('recipePromptInput').value).toBe('local prompt');
    expect(document.getElementById('recipeNegativePromptInput').value).toBe('local negative');
    expect(recipeModal.currentRecipe.title).toBe('Hydrated Title');
    expect(recipeModal.currentRecipe.tags).toEqual(['hydrated-tag']);
    expect(recipeModal.currentRecipe.gen_params.prompt).toBe('hydrated prompt');
    expect(recipeModal.currentRecipe.gen_params.negative_prompt).toBe('hydrated negative');
    expect(recipeModal.currentRecipe.source_path).toBe('https://example.com/hydrated');
  });

  it('cancels dirty edits back to hydrated values after hydration resolves', async () => {
    const deferred = createDeferred();
    fetchRecipeDetailsMock.mockReturnValueOnce(deferred.promise);

    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-cancel-hydrated',
      file_path: '/recipes/cancel-hydrated.json',
      title: 'Cached Title',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: 'https://example.com/cached-source',
      gen_params: {
        prompt: 'cached prompt',
        negative_prompt: 'cached negative',
      },
      loras: [],
    });

    document.querySelector('#recipeModalTitle .edit-icon').click();
    const titleInput = document.querySelector('#recipeTitleEditor .title-input');
    titleInput.value = 'Local Title';
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));

    document.getElementById('editPromptBtn').click();
    const promptInput = document.getElementById('recipePromptInput');
    promptInput.value = 'local prompt';
    promptInput.dispatchEvent(new Event('input', { bubbles: true }));

    document.querySelector('.source-url-edit-btn').click();
    const sourceInput = document.querySelector('.source-url-input');
    sourceInput.value = 'https://example.com/local-source';
    sourceInput.dispatchEvent(new Event('input', { bubbles: true }));

    deferred.resolve({
      id: 'recipe-cancel-hydrated',
      file_path: '/recipes/cancel-hydrated.json',
      title: 'Hydrated Title',
      source_path: 'https://example.com/hydrated-source',
      gen_params: {
        prompt: 'hydrated prompt',
        negative_prompt: 'hydrated negative',
      },
      loras: [],
    });

    await flushAsyncTasks();
    await flushAsyncTasks();

    expect(recipeModal.currentRecipe.title).toBe('Hydrated Title');
    expect(recipeModal.currentRecipe.source_path).toBe('https://example.com/hydrated-source');
    expect(recipeModal.currentRecipe.gen_params.prompt).toBe('hydrated prompt');

    recipeModal.cancelTitleEdit();
    recipeModal.cancelPromptEdit({
      contentId: 'recipePrompt',
      editorId: 'recipePromptEditor',
      inputId: 'recipePromptInput',
      field: 'prompt',
    });
    document.querySelector('.source-url-cancel-btn').click();

    expect(document.querySelector('#recipeTitleEditor .title-input').value).toBe('Hydrated Title');
    expect(document.getElementById('recipePromptInput').value).toBe('hydrated prompt');
    expect(document.querySelector('.source-url-input').value).toBe('https://example.com/hydrated-source');
  });

  it('replaces removed gen_params keys when hydration returns a smaller parameter set', async () => {
    const deferred = createDeferred();
    fetchRecipeDetailsMock.mockReturnValueOnce(deferred.promise);

    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div id="recipeCheckpoint"></div>
              <div id="recipeResourceDivider"></div>
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-gen-params',
      file_path: '/recipes/gen-params.json',
      title: 'Gen Params Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: '',
      gen_params: {
        prompt: 'old prompt',
        negative_prompt: 'old negative',
        sampler: 'euler',
        cfg_scale: 7,
      },
      loras: [],
    });

    deferred.resolve({
      id: 'recipe-gen-params',
      file_path: '/recipes/gen-params.json',
      title: 'Gen Params Recipe',
      gen_params: {
        sampler: 'dpmpp_2m',
      },
      loras: [],
    });

    await flushAsyncTasks();
    await flushAsyncTasks();

    expect(recipeModal.currentRecipe.gen_params).toEqual({ sampler: 'dpmpp_2m' });
    expect(document.getElementById('recipePrompt').textContent).toBe('No prompt information available');
    expect(document.getElementById('recipeNegativePrompt').textContent).toBe('No negative prompt information available');
    const otherParamsText = document.getElementById('recipeOtherParams').textContent;
    expect(otherParamsText).toContain('Sampler:');
    expect(otherParamsText).toContain('dpmpp_2m');
    expect(otherParamsText).not.toContain('CFG');
  });

  it('filters dirty generation params from recipe modal display', async () => {
    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div id="recipeModalTitle"></div>
        <div id="recipePreviewContainer"></div>
        <div id="recipeTagsContainer"></div>
        <div id="recipePrompt"></div>
        <textarea id="recipePromptInput"></textarea>
        <div id="recipeNegativePrompt"></div>
        <textarea id="recipeNegativePromptInput"></textarea>
        <div class="other-params" id="recipeOtherParams"></div>
        <div id="recipeCheckpoint"></div>
        <div id="recipeResourceDivider"></div>
        <div id="recipeLorasList"></div>
        <span id="recipeLorasCount"></span>
        <button id="viewRecipeLorasBtn"></button>
        
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: '',
      file_path: '/recipes/dirty-gen-params.json',
      title: 'Dirty Gen Params Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: '',
      gen_params: {
        Prompt: 'visible prompt',
        negativePrompt: 'visible negative',
        Sampler: 'euler',
        cfgScale: 7,
        Version: 'ComfyUI',
        raw_metadata: { prompt: 'hidden prompt' },
        RNG: 'cpu',
      },
      loras: [],
    });

    const otherParamsText = document.getElementById('recipeOtherParams').textContent;
    expect(document.getElementById('recipePrompt').textContent).toContain('visible prompt');
    expect(document.getElementById('recipeNegativePrompt').textContent).toContain('visible negative');
    expect(otherParamsText).toContain('Sampler:');
    expect(otherParamsText).toContain('CFG:');
    expect(otherParamsText).not.toContain('Version');
    expect(otherParamsText).not.toContain('raw_metadata');
    expect(otherParamsText).not.toContain('RNG');
  });

  it('prefers canonical generation params over legacy aliases in modal display', async () => {
    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div id="recipeModalTitle"></div>
        <div id="recipePreviewContainer"></div>
        <div id="recipeTagsContainer"></div>
        <div id="recipePrompt"></div>
        <textarea id="recipePromptInput"></textarea>
        <div id="recipeNegativePrompt"></div>
        <textarea id="recipeNegativePromptInput"></textarea>
        <div class="other-params" id="recipeOtherParams"></div>
        <div id="recipeCheckpoint"></div>
        <div id="recipeResourceDivider"></div>
        <div id="recipeLorasList"></div>
        <span id="recipeLorasCount"></span>
        <button id="viewRecipeLorasBtn"></button>
        
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: '',
      file_path: '/recipes/canonical-wins.json',
      title: 'Canonical Wins Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: '',
      gen_params: {
        Prompt: 'stale prompt',
        prompt: 'fresh prompt',
        negativePrompt: 'stale negative',
        negative_prompt: 'fresh negative',
        cfgScale: 3,
        cfg_scale: 7,
      },
      loras: [],
    });

    const otherParamsText = document.getElementById('recipeOtherParams').textContent;
    expect(document.getElementById('recipePrompt').textContent).toContain('fresh prompt');
    expect(document.getElementById('recipePrompt').textContent).not.toContain('stale prompt');
    expect(document.getElementById('recipeNegativePrompt').textContent).toContain('fresh negative');
    expect(document.getElementById('recipeNegativePrompt').textContent).not.toContain('stale negative');
    expect(otherParamsText).toContain('CFG:');
    expect(otherParamsText).toContain('7');
    expect(otherParamsText).not.toContain('3');
  });

  it('replaces cached checkpoint and loras with hydrated resources', async () => {
    fetchRecipeDetailsMock.mockResolvedValueOnce({
      id: 'recipe-resources',
      file_path: '/recipes/resources.json',
      title: 'Resources Recipe',
      gen_params: { prompt: 'hydrated prompt' },
      checkpoint: {
        name: 'New Checkpoint',
        modelName: 'New Checkpoint',
        preview_url: '/previews/checkpoint-new.png',
        inLibrary: true,
      },
      loras: [
        {
          modelName: 'Hydrated LoRA',
          modelVersionName: 'v2',
          preview_url: '/previews/lora-new.png',
          inLibrary: true,
          strength: 0.8,
        },
      ],
    });

    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div id="recipeCheckpoint"></div>
              <div id="recipeResourceDivider"></div>
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-resources',
      file_path: '/recipes/resources.json',
      title: 'Resources Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: '',
      gen_params: { prompt: 'cached prompt' },
      checkpoint: {
        name: 'Old Checkpoint',
        modelName: 'Old Checkpoint',
        preview_url: '/previews/checkpoint-old.png',
        inLibrary: true,
      },
      loras: [
        {
          modelName: 'Cached LoRA',
          modelVersionName: 'v1',
          preview_url: '/previews/lora-old.png',
          inLibrary: true,
          strength: 1.0,
        },
      ],
    });

    await flushAsyncTasks();
    await flushAsyncTasks();

    expect(recipeModal.currentRecipe.checkpoint.modelName).toBe('New Checkpoint');
    expect(recipeModal.currentRecipe.loras).toHaveLength(1);
    expect(recipeModal.currentRecipe.loras[0].modelName).toBe('Hydrated LoRA');
    expect(document.getElementById('recipeCheckpoint').textContent).toContain('New Checkpoint');
    expect(document.getElementById('recipeLorasList').textContent).toContain('Hydrated LoRA');
    expect(document.getElementById('recipeLorasList').textContent).not.toContain('Cached LoRA');
  });

  it('clears optional recipe fields when hydration omits them', async () => {
    fetchRecipeDetailsMock.mockResolvedValueOnce({
      id: 'recipe-clear-optional',
      file_path: '/recipes/clear-optional.json',
      title: 'Cleared Recipe',
    });

    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div id="recipeCheckpoint"></div>
              <div id="recipeResourceDivider"></div>
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-clear-optional',
      file_path: '/recipes/clear-optional.json',
      title: 'Cached Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: 'https://example.com/stale-source',
      gen_params: {
        prompt: 'stale prompt',
        negative_prompt: 'stale negative',
        sampler: 'euler',
      },
      checkpoint: {
        name: 'Stale Checkpoint',
        modelName: 'Stale Checkpoint',
        preview_url: '/previews/stale-checkpoint.png',
        inLibrary: true,
      },
      loras: [
        {
          modelName: 'Stale LoRA',
          modelVersionName: 'v1',
          preview_url: '/previews/stale-lora.png',
          inLibrary: true,
          strength: 1.0,
        },
      ],
    });

    await flushAsyncTasks();
    await flushAsyncTasks();

    expect(recipeModal.currentRecipe.source_path).toBe('');
    expect(recipeModal.currentRecipe.gen_params).toEqual({});
    expect(recipeModal.currentRecipe.checkpoint).toBeUndefined();
    expect(recipeModal.currentRecipe.loras).toBeUndefined();
    expect(document.querySelector('.source-url-text').textContent).toBe('No source URL');
    expect(document.getElementById('recipePrompt').textContent).toBe('No prompt information available');
    expect(document.getElementById('recipeNegativePrompt').textContent).toBe('No negative prompt information available');
    expect(document.getElementById('recipeOtherParams').textContent).toContain('No additional parameters available');
    expect(document.getElementById('recipeCheckpoint').textContent).toBe('');
    expect(document.getElementById('recipeLorasList').textContent).toContain('No LoRAs associated with this recipe');
  });

  it('refreshes the source URL input when hydration completes while editing', async () => {
    const deferred = createDeferred();
    fetchRecipeDetailsMock.mockReturnValueOnce(deferred.promise);

    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-5',
      file_path: '/recipes/editing.json',
      title: 'Editing Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: '',
      gen_params: { prompt: 'cached' },
      loras: [],
    });

    await new Promise((resolve) => setTimeout(resolve, 60));

    const editButton = document.querySelector('.source-url-edit-btn');
    editButton.click();

    const sourceInput = document.querySelector('.source-url-input');
    sourceInput.value = 'https://example.com/local-edit';
    sourceInput.dispatchEvent(new Event('input', { bubbles: true }));

    deferred.resolve({
      id: 'recipe-5',
      file_path: '/recipes/editing.json',
      title: 'Editing Recipe',
      source_path: 'https://example.com/hydrated-edit',
      gen_params: { prompt: 'hydrated' },
      loras: [],
    });

    await flushAsyncTasks();

    expect(sourceInput.value).toBe('https://example.com/local-edit');
    expect(document.querySelector('.source-url-text').textContent).toBe('https://example.com/hydrated-edit');
    expect(recipeModal.currentRecipe.source_path).toBe('https://example.com/hydrated-edit');
  });

  it('keeps a freshly saved source URL when hydration resolves later', async () => {
    const deferred = createDeferred();
    fetchRecipeDetailsMock.mockReturnValueOnce(deferred.promise);

    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-6',
      file_path: '/recipes/saved.json',
      title: 'Saved Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: '',
      gen_params: { prompt: 'cached' },
      loras: [],
    });

    await new Promise((resolve) => setTimeout(resolve, 60));

    const editButton = document.querySelector('.source-url-edit-btn');
    editButton.click();
    const sourceInput = document.querySelector('.source-url-input');
    sourceInput.value = 'https://example.com/new-source';
    sourceInput.dispatchEvent(new Event('input', { bubbles: true }));

    document.querySelector('.source-url-save-btn').click();
    await updateRecipeMetadataMock.mock.results[0].value;
    await flushAsyncTasks();

    deferred.resolve({
      id: 'recipe-6',
      file_path: '/recipes/saved.json',
      title: 'Saved Recipe',
      source_path: 'https://example.com/stale-source',
      gen_params: { prompt: 'hydrated' },
      loras: [],
    });

    await flushAsyncTasks();

    expect(recipeModal.currentRecipe.source_path).toBe('https://example.com/new-source');
    expect(document.querySelector('.source-url-text').textContent).toBe('https://example.com/new-source');
    expect(recipeModal.filePath).toBe('/recipes/saved.json');
  });

  it('writes metadata using the hydrated path while keeping list updates keyed to the original card path', async () => {
    fetchRecipeDetailsMock.mockResolvedValueOnce({
      id: 'recipe-moved',
      file_path: '/recipes/new-folder/moved.json',
      title: 'Moved Recipe',
      source_path: '',
      gen_params: { prompt: 'hydrated prompt' },
      loras: [],
    });

    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                  <button class="action-btn view-loras-btn" id="viewRecipeLorasBtn" title="View all LoRAs in this recipe">
                    <i class="fas fa-external-link-alt"></i>
                  </button>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-moved',
      file_path: '/recipes/original-folder/moved.json',
      title: 'Moved Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: '',
      gen_params: { prompt: 'cached prompt' },
      loras: [],
    });

    await flushAsyncTasks();
    await flushAsyncTasks();

    const editIcon = document.querySelector('#recipeModalTitle .edit-icon');
    editIcon.dispatchEvent(new Event('click', { bubbles: true }));

    const titleInput = document.querySelector('#recipeTitleEditor .title-input');
    titleInput.value = 'Updated After Move';
    recipeModal.saveTitleEdit();

    expect(updateRecipeMetadataMock).toHaveBeenCalledWith(
      '/recipes/new-folder/moved.json',
      { title: 'Updated After Move' },
      { listFilePath: '/recipes/original-folder/moved.json' }
    );
  });

  it('saves prompt edits on Enter while preserving Shift+Enter for new lines', async () => {
    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();
    const promptConfig = {
      contentId: 'recipePrompt',
      editorId: 'recipePromptEditor',
      inputId: 'recipePromptInput',
      field: 'prompt',
      placeholder: 'No prompt information available',
      successKey: 'toast.recipes.promptUpdated',
      successFallback: 'Prompt updated successfully',
    };

    recipeModal.showRecipeDetails({
      id: 'recipe-2',
      file_path: '/recipes/prompt.json',
      title: 'Prompt Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: '',
      gen_params: {
        prompt: 'old prompt',
        negative_prompt: 'keep negative',
        steps: 30,
        cfg_scale: 7,
        raw_metadata: { prompt: 'preserve me' },
        Version: 'ComfyUI',
      },
      loras: [],
    });

    await flushAsyncTasks();

    document.getElementById('editPromptBtn').click();
    const textarea = document.getElementById('recipePromptInput');
    textarea.focus();
    textarea.value = 'new prompt text';
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
    await flushAsyncTasks();

    expect(updateRecipeMetadataMock).not.toHaveBeenCalled();

    await recipeModal.savePromptEdit(promptConfig);
    await flushAsyncTasks();
    await updateRecipeMetadataMock.mock.results[0].value;
    await flushAsyncTasks();

    expect(updateRecipeMetadataMock).toHaveBeenCalledWith(
      '/recipes/prompt.json',
      {
        gen_params: {
          prompt: 'new prompt text',
          negative_prompt: 'keep negative',
          steps: 30,
          cfg_scale: 7,
          raw_metadata: { prompt: 'preserve me' },
          Version: 'ComfyUI',
        },
      },
      { listFilePath: '/recipes/prompt.json' }
    );
    expect(document.getElementById('recipePrompt').textContent).toBe('new prompt text');
    expect(recipeModal.currentRecipe.gen_params.prompt).toBe('new prompt text');
  });

  it('cancels negative prompt edits on Escape without saving', async () => {
    document.body.innerHTML = `
      <div id="recipeModal" class="modal">
        <div class="modal-content">
          <header class="recipe-modal-header">
            <h2 id="recipeModalTitle">Recipe Details</h2>
            <div class="recipe-header-actions" id="recipeHeaderActions">
              <button class="modal-send-btn" id="sendRecipeBtn" title="Send Recipe to ComfyUI">
                <i class="fas fa-paper-plane"></i> <span>Send to ComfyUI</span>
              </button>
            </div>
            <div id="recipeTagsContainer"></div>
          </header>
          <div class="modal-body">
            <div class="recipe-media-column">
              <div class="recipe-preview-container" id="recipePreviewContainer">
                <img id="recipeModalImage" src="" alt="Recipe Preview" class="recipe-preview-media">
              </div>
            </div>
              <div class="info-section recipe-gen-params">
                <div class="gen-params-container">
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyPromptBtn" title="Copy Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editPromptBtn" title="Edit Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipePrompt"></div>
                    <div class="param-editor" id="recipePromptEditor">
                      <textarea class="param-textarea" id="recipePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="param-group info-item">
                    <div class="param-header">
                      <label>Negative Prompt</label>
                      <div class="param-actions">
                        <button class="copy-btn" id="copyNegativePromptBtn" title="Copy Negative Prompt"><i class="fas fa-copy"></i></button>
                        <button class="edit-btn" id="editNegativePromptBtn" title="Edit Negative Prompt"><i class="fas fa-pencil-alt"></i></button>
                      </div>
                    </div>
                    <div class="param-content" id="recipeNegativePrompt"></div>
                    <div class="param-editor" id="recipeNegativePromptEditor">
                      <textarea class="param-textarea" id="recipeNegativePromptInput"></textarea>
                    </div>
                  </div>
                  <div class="other-params" id="recipeOtherParams"></div>
                </div>
              </div>
            <div class="info-section recipe-bottom-section">
              <div class="recipe-section-header">
                <h3>Resources</h3>
                <div class="recipe-section-actions">
                  <span id="recipeLorasCount"><i class="fas fa-layer-group"></i> 0 LoRAs</span>
                </div>
              </div>
              <div class="recipe-loras-list" id="recipeLorasList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const { RecipeModal } = await import('../../../static/js/components/RecipeModal.js');
    const recipeModal = new RecipeModal();

    recipeModal.showRecipeDetails({
      id: 'recipe-3',
      file_path: '/recipes/negative.json',
      title: 'Negative Recipe',
      tags: [],
      file_url: '',
      preview_url: '',
      source_path: '',
      gen_params: {
        prompt: '',
        negative_prompt: 'existing negative',
        steps: 20,
      },
      loras: [],
    });

    document.getElementById('editNegativePromptBtn').click();
    const textarea = document.getElementById('recipeNegativePromptInput');
    textarea.value = 'changed negative';
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(updateRecipeMetadataMock).not.toHaveBeenCalled();
    expect(modalManagerMock.closeModal).not.toHaveBeenCalled();
    expect(document.getElementById('recipeNegativePrompt').textContent).toBe('existing negative');
    expect(document.getElementById('recipeNegativePromptEditor').classList.contains('active')).toBe(false);
  });

  it('shows the global filename template entry only for model types with templates', async () => {
    const menu = await createGlobalFilenameTemplateMenu();
    const item = document.querySelector('[data-action="apply-filename-template"]');

    for (const pageType of ['loras', 'checkpoints', 'embeddings']) {
      getCurrentModelTypeMock.mockReturnValue(pageType);
      menu.showMenu(100, 200);
      expect(item.classList.contains('hidden')).toBe(false);
    }

    for (const pageType of ['recipes', 'other', 'workflows', 'wildcards']) {
      getCurrentModelTypeMock.mockReturnValue(pageType);
      menu.showMenu(100, 200);
      expect(item.classList.contains('hidden')).toBe(true);
    }
  });

  it('previews and applies the filename template to the whole library after confirmation', async () => {
    stateStub.global.settings.download_filename_templates = { lora: '{model_name}' };
    getCurrentModelTypeMock.mockReturnValue('loras');
    const menu = await createGlobalFilenameTemplateMenu();

    menu.showMenu(100, 200);
    document.querySelector('[data-action="apply-filename-template"]')
      .dispatchEvent(new Event('click', { bubbles: true }));
    await flushAsyncTasks();
    await flushAsyncTasks();

    expect(getModelApiClientMock).toHaveBeenCalledWith('loras');
    expect(previewFilenameTemplateMock).toHaveBeenCalledWith();
    expect(showConfirmationModalMock).toHaveBeenCalledWith({
      title: 'Apply filename template to library?',
      message: '2 of 5 files in this library will be renamed according to the filename template. 3 already match; 0 cannot be renamed. This changes the relative path ComfyUI sees; each model keeps its original filename in metadata.',
      confirmText: 'Rename 2 Files',
    });
    expect(applyFilenameTemplateMock).toHaveBeenCalledWith();
    expect(resetAndReloadMock).toHaveBeenCalledWith(true);
  });

  it('uses revert wording and does not apply when library confirmation is cancelled', async () => {
    showConfirmationModalMock.mockResolvedValue(false);
    getCurrentModelTypeMock.mockReturnValue('loras');
    const menu = await createGlobalFilenameTemplateMenu();

    await menu.applyFilenameTemplateToLibrary();

    expect(showConfirmationModalMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Restore original filenames?',
      message: 'No filename template is configured, so this restores recorded original filenames instead. 2 of 5 files in this library will get their original name back; 3 have no recorded original or already match; 0 cannot be renamed.',
      confirmText: 'Restore 2 Filenames',
    }));
    expect(applyFilenameTemplateMock).not.toHaveBeenCalled();
    expect(resetAndReloadMock).not.toHaveBeenCalled();
  });

  it('skips confirmation when the whole library already matches the template', async () => {
    previewFilenameTemplateMock.mockResolvedValue({
      summary: { total: 5, success: 0, skipped: 5, failures: 0 },
    });
    getCurrentModelTypeMock.mockReturnValue('loras');
    const menu = await createGlobalFilenameTemplateMenu();

    await menu.applyFilenameTemplateToLibrary();

    expect(showToastMock).toHaveBeenCalledWith(
      'toast.loras.filenameTemplateNothingToRename', {}, 'info'
    );
    expect(showConfirmationModalMock).not.toHaveBeenCalled();
    expect(applyFilenameTemplateMock).not.toHaveBeenCalled();
  });

  it('processes global context menu actions for downloads and cleanup', async () => {
    document.body.innerHTML = `
      <div id="globalContextMenu" class="context-menu">
        <div class="context-menu-item has-submenu" data-has-submenu="download-example-images">
          <div class="context-submenu">
            <div class="context-menu-item" data-action="download-missing-example-images"></div>
            <div class="context-menu-item" data-action="download-example-images"></div>
          </div>
        </div>
        <div class="context-menu-item" data-action="check-model-updates"></div>
        <div class="context-menu-item" data-action="fetch-missing-licenses"></div>
        <div class="context-menu-item" data-action="cleanup-example-images-folders"></div>
        <div class="context-menu-item" data-action="manage-excluded-models"></div>
      </div>
    `;

    const { GlobalContextMenu } = await import('../../../static/js/components/ContextMenu/GlobalContextMenu.js');
    const menu = new GlobalContextMenu();

    stateStub.global.settings.example_images_path = '/tmp/examples';
    stateStub.global.settings.optimize_example_images = false;
    stateStub.global.settings.enable_other_models = true;
    window.exampleImagesManager = {
      isDownloading: false,
      isPaused: false,
      isStopping: false,
      hasShownCompletionToast: false,
      updateUI: vi.fn(),
      showProgressPanel: vi.fn(),
      startProgressUpdates: vi.fn(),
      updateDownloadButtonText: vi.fn(),
    };
    window.pageControls = {
      enterExcludedView: vi.fn().mockResolvedValue(undefined),
    };

    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, moved_total: 2 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, records: [{ id: 1 }] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, updated: [{ modelId: 42 }] }),
      });

    menu.showMenu(100, 200);
    const downloadItem = document.querySelector('[data-action="download-example-images"]');
    downloadItem.dispatchEvent(new Event('click', { bubbles: true }));
    expect(downloadItem.classList.contains('disabled')).toBe(true);

    expect(global.fetch).toHaveBeenCalledWith('/api/lm/download-example-images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: true, optimize: false, model_types: ['lora', 'checkpoint', 'embedding', 'other'] })
    });
    expect(global.fetch).toHaveBeenCalledTimes(1);

    const responsePromise = global.fetch.mock.results[0].value;
    const response = await responsePromise;
    await response.json();
    await flushAsyncTasks();
    expect(downloadItem.classList.contains('disabled')).toBe(false);
    expect(window.exampleImagesManager.isDownloading).toBe(true);
    expect(document.getElementById('globalContextMenu').style.display).toBe('none');

    menu.showMenu(240, 320);
    const cleanupItem = document.querySelector('[data-action="cleanup-example-images-folders"]');
    cleanupItem.dispatchEvent(new Event('click', { bubbles: true }));
    expect(cleanupItem.classList.contains('disabled')).toBe(true);

    expect(global.fetch).toHaveBeenCalledWith('/api/lm/cleanup-example-image-folders', { method: 'POST' });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    const cleanupResponsePromise = global.fetch.mock.results[1].value;
    const cleanupResponse = await cleanupResponsePromise;
    await response.json();
    await flushAsyncTasks();
    expect(cleanupItem.classList.contains('disabled')).toBe(false);
    expect(menu._cleanupInProgress).toBe(false);

    localStorage.setItem('lora_manager_ack_check_updates_for_all_models', 'true');

    menu.showMenu(360, 420);
    const checkUpdatesItem = document.querySelector('[data-action="check-model-updates"]');
    checkUpdatesItem.dispatchEvent(new Event('click', { bubbles: true }));
    expect(checkUpdatesItem.classList.contains('disabled')).toBe(true);

    await flushAsyncTasks();

    expect(global.fetch).toHaveBeenNthCalledWith(3, '/api/lm/loras/updates/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: false }),
      signal: expect.any(AbortSignal),
    });

    const updateResponse = await global.fetch.mock.results[1].value;
    await updateResponse.json();
    await flushAsyncTasks();

    expect(showToastMock).toHaveBeenCalledWith(
      'globalContextMenu.checkModelUpdates.success',
      { count: 1, type: 'LoRA' },
      'success'
    );
    expect(loadingManagerStub.showSimpleLoading).toHaveBeenCalledWith('Checking for LoRA updates...');
    expect(loadingManagerStub.hide).toHaveBeenCalled();
    expect(resetAndReloadMock).toHaveBeenCalledWith(false);
    expect(checkUpdatesItem.classList.contains('disabled')).toBe(false);

    menu.showMenu(480, 520);
    const fetchMissingItem = document.querySelector('[data-action="fetch-missing-licenses"]');
    fetchMissingItem.dispatchEvent(new Event('click', { bubbles: true }));
    expect(fetchMissingItem.classList.contains('disabled')).toBe(true);

    const fetchMissingResponse = await global.fetch.mock.results[3].value;
    await fetchMissingResponse.json();
    await flushAsyncTasks();

    expect(global.fetch).toHaveBeenNthCalledWith(4, '/api/lm/loras/updates/fetch-missing-license', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    expect(showToastMock).toHaveBeenCalledWith(
      'globalContextMenu.fetchMissingLicenses.success',
      { count: 1, type: 'LoRA', typePlural: 'LoRAs' },
      'success'
    );
    expect(loadingManagerStub.showSimpleLoading).toHaveBeenNthCalledWith(2, 'Refreshing license metadata for LoRAs...');
    expect(fetchMissingItem.classList.contains('disabled')).toBe(false);

    menu.showMenu(560, 600);
    const excludedItem = document.querySelector('[data-action="manage-excluded-models"]');
    excludedItem.dispatchEvent(new Event('click', { bubbles: true }));
    expect(window.pageControls.enterExcludedView).toHaveBeenCalledTimes(1);
  });

  it('hides the model-only entries on the workflows page', async () => {
    document.body.innerHTML = `
      <div id="globalContextMenu" class="context-menu">
        <div class="context-menu-item" data-action="manage-excluded-models"></div>
        <div class="context-menu-item has-submenu" data-has-submenu="download-example-images">
          <div class="context-submenu">
            <div class="context-menu-item" data-action="download-missing-example-images"></div>
            <div class="context-menu-item" data-action="download-example-images"></div>
          </div>
        </div>
        <div class="context-menu-item" data-action="cleanup-example-images-folders"></div>
        <div class="context-menu-item" data-action="check-model-updates"></div>
      </div>
    `;

    const { GlobalContextMenu } = await import('../../../static/js/components/ContextMenu/GlobalContextMenu.js');
    const menu = new GlobalContextMenu();
    const byAction = (action) => document.querySelector(`[data-action="${action}"]`);
    const downloadExamplesTrigger = document.querySelector('[data-has-submenu="download-example-images"]');
    const modelOnly = ['manage-excluded-models', 'cleanup-example-images-folders'];

    stateStub.currentPageType = 'workflows';
    menu.showMenu(100, 200);
    for (const action of modelOnly) {
      expect(byAction(action).classList.contains('hidden')).toBe(true);
    }
    // The download entries live in a submenu, so the trigger is what hides.
    expect(downloadExamplesTrigger.classList.contains('hidden')).toBe(true);
    // Workflow metadata is tracked from CivitAI, so the update check stays.
    expect(byAction('check-model-updates').classList.contains('hidden')).toBe(false);

    stateStub.currentPageType = 'loras';
    menu.showMenu(100, 200);
    for (const action of modelOnly) {
      expect(byAction(action).classList.contains('hidden')).toBe(false);
    }
    expect(downloadExamplesTrigger.classList.contains('hidden')).toBe(false);

    delete stateStub.currentPageType;
  });

  it('routes global example image actions to missing-only and re-process paths', async () => {
    document.body.innerHTML = `
      <div id="globalContextMenu" class="context-menu">
        <div class="context-menu-item has-submenu" data-has-submenu="download-example-images">
          <div class="context-submenu">
            <div class="context-menu-item" data-action="download-missing-example-images"></div>
            <div class="context-menu-item" data-action="download-example-images"></div>
          </div>
        </div>
      </div>
    `;

    const { GlobalContextMenu } = await import('../../../static/js/components/ContextMenu/GlobalContextMenu.js');
    const menu = new GlobalContextMenu();

    stateStub.global.settings.example_images_path = '/tmp/examples';
    stateStub.global.settings.optimize_example_images = false;
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) });

    menu.showMenu(100, 200);
    document.querySelector('[data-action="download-missing-example-images"]')
      .dispatchEvent(new Event('click', { bubbles: true }));

    expect(global.fetch).toHaveBeenCalledWith('/api/lm/download-example-images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: false, optimize: false, model_types: ['lora', 'checkpoint', 'embedding'] })
    });

    menu.showMenu(100, 200);
    document.querySelector('[data-action="download-example-images"]')
      .dispatchEvent(new Event('click', { bubbles: true }));

    expect(global.fetch).toHaveBeenLastCalledWith('/api/lm/download-example-images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: true, optimize: false, model_types: ['lora', 'checkpoint', 'embedding'] })
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('routes single-model example downloads to missing-only and force paths', async () => {
    document.body.innerHTML = `
      <div id="loraContextMenu" class="context-menu">
        <div class="context-menu-item has-submenu" data-has-submenu="download-examples">
          <div class="context-submenu">
            <div class="context-menu-item" data-action="download-examples"></div>
            <div class="context-menu-item" data-action="download-examples-force"></div>
          </div>
        </div>
      </div>
    `;

    const { LoraContextMenu } = await import('../../../static/js/components/ContextMenu/LoraContextMenu.js');
    const contextMenu = new LoraContextMenu();

    const card = document.createElement('div');
    card.className = 'model-card';
    card.dataset.filepath = '/models/test.safetensors';
    card.dataset.sha256 = 'abc123hash';
    document.body.appendChild(card);

    contextMenu.showMenu(100, 100, card);

    document.querySelector('[data-action="download-examples"]').dispatchEvent(new Event('click', { bubbles: true }));
    expect(downloadExampleImagesApiMock).toHaveBeenCalledWith(['abc123hash'], null, { force: false });

    contextMenu.showMenu(100, 100, card);
    document.querySelector('[data-action="download-examples-force"]').dispatchEvent(new Event('click', { bubbles: true }));
    expect(downloadExampleImagesApiMock).toHaveBeenCalledWith(['abc123hash'], null, { force: true });
  });

  it('runs global recipe rematch with polling and opens the summary modal', async () => {
    document.body.innerHTML = `
      <div id="globalContextMenu" class="context-menu">
        <div class="context-menu-item" data-action="rematch-recipes"></div>
      </div>
    `;

    const { GlobalContextMenu } = await import('../../../static/js/components/ContextMenu/GlobalContextMenu.js');
    const menu = new GlobalContextMenu();
    const rematchItem = document.querySelector('[data-action="rematch-recipes"]');

    const progressUI = {
      updateProgress: vi.fn(),
      showCancelButton: vi.fn(),
      complete: vi.fn().mockResolvedValue(undefined),
    };
    loadingManagerStub.showEnhancedProgress = vi.fn(() => progressUI);
    window.recipesPage = { refresh: vi.fn() };

    // Menu item is recipes-page only
    stateStub.currentPageType = 'recipes';
    menu.showMenu(100, 200);
    expect(rematchItem.classList.contains('hidden')).toBe(false);
    stateStub.currentPageType = 'loras';
    menu.showMenu(100, 200);
    expect(rematchItem.classList.contains('hidden')).toBe(true);
    stateStub.currentPageType = 'recipes';
    menu.showMenu(100, 200);

    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          progress: { status: 'completed', rematched: 2, skipped: 1, errors: 0, total: 3, matched_recipes: 2, matched_entries: 5, unresolved_recipes: 1, unresolved_entries: 1 },
        }),
      });

    rematchItem.dispatchEvent(new Event('click', { bubbles: true }));
    // The click only opens the options dialog — nothing starts yet.
    expect(global.fetch).not.toHaveBeenCalled();
    expect(rematchItem.classList.contains('disabled')).toBe(false);

    const rematchModalManager = await getRematchModalManager();
    const runPromise = rematchModalManager.confirmOptions();
    expect(rematchItem.classList.contains('disabled')).toBe(true);

    for (let i = 0; i < 5; i++) {
      await flushAsyncTasks();
    }
    await runPromise;

    expect(global.fetch).toHaveBeenNthCalledWith(1, '/api/lm/recipes/rematch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ relaxed: false }),
    });
    expect(global.fetch).toHaveBeenNthCalledWith(2, '/api/lm/recipes/rematch-progress');
    expect(global.fetch).toHaveBeenCalledTimes(2);

    expect(progressUI.showCancelButton).toHaveBeenCalledTimes(1);
    // A non-noop run opens the summary modal instead of toasting; the
    // progress overlay completes without a message.
    expect(progressUI.complete).toHaveBeenCalledWith();
    expect(showToastMock).not.toHaveBeenCalledWith(
      'globalContextMenu.rematchRecipes.success',
      expect.anything(),
      expect.anything()
    );
    const summaryModal = document.getElementById('rematchSummaryModal');
    expect(summaryModal).not.toBeNull();
    // unresolved_entries > 0 forces the warning header
    expect(summaryModal.querySelector('.summary-header').classList.contains('warning')).toBe(true);
    expect(summaryModal.querySelector('.stat-card-success .stat-card-value').textContent).toBe('5');
    expect(summaryModal.querySelector('.stat-card-skipped .stat-card-value').textContent).toBe('0');
    expect(summaryModal.querySelector('.stat-card-total .stat-card-value').textContent).toBe('1');
    expect(summaryModal.querySelector('.stat-card-failure .stat-card-value').textContent).toBe('0');
    expect(window.recipesPage.refresh).toHaveBeenCalledTimes(1);
    expect(rematchItem.classList.contains('disabled')).toBe(false);
    expect(menu._rematchInProgress).toBe(false);

    delete window.recipesPage;
    delete stateStub.currentPageType;
  });

  it('opens the summary modal with a warning header when a global rematch completes with failures', async () => {
    document.body.innerHTML = `
      <div id="globalContextMenu" class="context-menu">
        <div class="context-menu-item" data-action="rematch-recipes"></div>
      </div>
    `;

    const { GlobalContextMenu } = await import('../../../static/js/components/ContextMenu/GlobalContextMenu.js');
    const menu = new GlobalContextMenu();
    const rematchItem = document.querySelector('[data-action="rematch-recipes"]');

    const progressUI = {
      updateProgress: vi.fn(),
      showCancelButton: vi.fn(),
      complete: vi.fn().mockResolvedValue(undefined),
    };
    loadingManagerStub.showEnhancedProgress = vi.fn(() => progressUI);
    window.recipesPage = { refresh: vi.fn() };

    stateStub.currentPageType = 'recipes';
    menu.showMenu(100, 200);

    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          progress: { status: 'completed', rematched: 2, skipped: 0, errors: 2, total: 3, matched_recipes: 2, matched_entries: 5, unresolved_recipes: 0, unresolved_entries: 0 },
        }),
      });

    rematchItem.dispatchEvent(new Event('click', { bubbles: true }));
    expect(global.fetch).not.toHaveBeenCalled();

    const rematchModalManager = await getRematchModalManager();
    const runPromise = rematchModalManager.confirmOptions();

    for (let i = 0; i < 5; i++) {
      await flushAsyncTasks();
    }
    await runPromise;

    expect(progressUI.complete).toHaveBeenCalledWith();
    const summaryModal = document.getElementById('rematchSummaryModal');
    expect(summaryModal).not.toBeNull();
    expect(summaryModal.querySelector('.summary-header').classList.contains('warning')).toBe(true);
    expect(summaryModal.querySelector('.stat-card-failure .stat-card-value').textContent).toBe('2');
    expect(menu._rematchInProgress).toBe(false);

    delete window.recipesPage;
    delete stateStub.currentPageType;
  });

  it('opens the summary modal with an error header when every recipe in a global rematch failed', async () => {
    document.body.innerHTML = `
      <div id="globalContextMenu" class="context-menu">
        <div class="context-menu-item" data-action="rematch-recipes"></div>
      </div>
    `;

    const { GlobalContextMenu } = await import('../../../static/js/components/ContextMenu/GlobalContextMenu.js');
    const menu = new GlobalContextMenu();
    const rematchItem = document.querySelector('[data-action="rematch-recipes"]');

    const progressUI = {
      updateProgress: vi.fn(),
      showCancelButton: vi.fn(),
      complete: vi.fn().mockResolvedValue(undefined),
    };
    loadingManagerStub.showEnhancedProgress = vi.fn(() => progressUI);
    window.recipesPage = { refresh: vi.fn() };

    stateStub.currentPageType = 'recipes';
    menu.showMenu(100, 200);

    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          progress: { status: 'completed', rematched: 0, skipped: 0, errors: 3, total: 3, matched_recipes: 0, matched_entries: 0, unresolved_recipes: 0, unresolved_entries: 0 },
        }),
      });

    rematchItem.dispatchEvent(new Event('click', { bubbles: true }));
    expect(global.fetch).not.toHaveBeenCalled();

    const rematchModalManager = await getRematchModalManager();
    const runPromise = rematchModalManager.confirmOptions();

    for (let i = 0; i < 5; i++) {
      await flushAsyncTasks();
    }
    await runPromise;

    expect(progressUI.complete).toHaveBeenCalledWith();
    const summaryModal = document.getElementById('rematchSummaryModal');
    expect(summaryModal).not.toBeNull();
    expect(summaryModal.querySelector('.summary-header').classList.contains('error')).toBe(true);
    expect(summaryModal.querySelector('.stat-card-failure .stat-card-value').textContent).toBe('3');
    expect(menu._rematchInProgress).toBe(false);

    delete window.recipesPage;
    delete stateStub.currentPageType;
  });

  it('opens the summary modal listing unresolved entries when a global rematch found no local matches', async () => {
    document.body.innerHTML = `
      <div id="globalContextMenu" class="context-menu">
        <div class="context-menu-item" data-action="rematch-recipes"></div>
      </div>
    `;

    const { GlobalContextMenu } = await import('../../../static/js/components/ContextMenu/GlobalContextMenu.js');
    const menu = new GlobalContextMenu();
    const rematchItem = document.querySelector('[data-action="rematch-recipes"]');

    const progressUI = {
      updateProgress: vi.fn(),
      showCancelButton: vi.fn(),
      complete: vi.fn().mockResolvedValue(undefined),
    };
    loadingManagerStub.showEnhancedProgress = vi.fn(() => progressUI);
    window.recipesPage = { refresh: vi.fn() };

    stateStub.currentPageType = 'recipes';
    menu.showMenu(100, 200);

    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          progress: { status: 'completed', rematched: 0, skipped: 2, errors: 0, total: 3, matched_recipes: 0, matched_entries: 0, unresolved_recipes: 1, unresolved_entries: 2 },
        }),
      });

    rematchItem.dispatchEvent(new Event('click', { bubbles: true }));
    expect(global.fetch).not.toHaveBeenCalled();

    const rematchModalManager = await getRematchModalManager();
    const runPromise = rematchModalManager.confirmOptions();

    for (let i = 0; i < 5; i++) {
      await flushAsyncTasks();
    }
    await runPromise;

    expect(progressUI.complete).toHaveBeenCalledWith();
    const summaryModal = document.getElementById('rematchSummaryModal');
    expect(summaryModal).not.toBeNull();
    expect(summaryModal.querySelector('.summary-header').classList.contains('warning')).toBe(true);
    expect(summaryModal.querySelector('.stat-card-total .stat-card-value').textContent).toBe('2');
    expect(menu._rematchInProgress).toBe(false);

    delete window.recipesPage;
    delete stateStub.currentPageType;
  });

  it('opens the summary modal marked as cancelled when a global rematch is cancelled', async () => {
    document.body.innerHTML = `
      <div id="globalContextMenu" class="context-menu">
        <div class="context-menu-item" data-action="rematch-recipes"></div>
      </div>
    `;

    const { GlobalContextMenu } = await import('../../../static/js/components/ContextMenu/GlobalContextMenu.js');
    const menu = new GlobalContextMenu();
    const rematchItem = document.querySelector('[data-action="rematch-recipes"]');

    const progressUI = {
      updateProgress: vi.fn(),
      showCancelButton: vi.fn(),
      complete: vi.fn().mockResolvedValue(undefined),
    };
    loadingManagerStub.showEnhancedProgress = vi.fn(() => progressUI);

    stateStub.currentPageType = 'recipes';
    menu.showMenu(100, 200);

    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          progress: { status: 'cancelled', rematched: 1, skipped: 0, errors: 0, total: 3, matched_recipes: 1, matched_entries: 2, unresolved_recipes: 0, unresolved_entries: 0 },
        }),
      });

    rematchItem.dispatchEvent(new Event('click', { bubbles: true }));
    expect(global.fetch).not.toHaveBeenCalled();

    const rematchModalManager = await getRematchModalManager();
    const runPromise = rematchModalManager.confirmOptions();

    for (let i = 0; i < 5; i++) {
      await flushAsyncTasks();
    }
    await runPromise;

    expect(progressUI.complete).toHaveBeenCalledWith('Rematch cancelled. 1 recipes updated (2 entries).');
    const summaryModal = document.getElementById('rematchSummaryModal');
    expect(summaryModal).not.toBeNull();
    expect(summaryModal.querySelector('.rematch-cancelled-note')).not.toBeNull();
    expect(summaryModal.querySelector('.summary-header').classList.contains('warning')).toBe(true);
    expect(summaryModal.querySelector('.stat-card-success .stat-card-value').textContent).toBe('2');
    expect(menu._rematchInProgress).toBe(false);

    delete stateStub.currentPageType;
  });

  it('opens the relink modal from the relink-civitai menu action', async () => {
    document.body.innerHTML = `
      <div id="loraContextMenu" class="context-menu">
        <div class="context-menu-item has-submenu" data-has-submenu="link-model">
          <div class="context-submenu">
            <div class="context-menu-item" data-action="relink-civitai"></div>
          </div>
        </div>
      </div>
      <div id="relinkCivitaiModal" class="modal">
        <input type="text" id="civitaiModelUrl" />
        <div class="input-error" id="civitaiModelUrlError"></div>
        <button class="confirm-btn" id="confirmRelinkBtn"></button>
      </div>
    `;

    const { LoraContextMenu } = await import('../../../static/js/components/ContextMenu/LoraContextMenu.js');
    const contextMenu = new LoraContextMenu();
    const showModalSpy = vi.spyOn(contextMenu, 'showRelinkCivitaiModal').mockImplementation(() => {});

    const card = document.createElement('div');
    card.className = 'model-card';
    card.dataset.filepath = '/models/test.safetensors';
    document.body.appendChild(card);

    contextMenu.showMenu(100, 100, card);
    document.querySelector('[data-action="relink-civitai"]').dispatchEvent(new Event('click', { bubbles: true }));

    expect(showModalSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects an unsupported relink URL with an inline error and no fetch', async () => {
    document.body.innerHTML = `
      <div id="loraContextMenu" class="context-menu"></div>
      <div id="relinkCivitaiModal" class="modal">
        <input type="text" id="civitaiModelUrl" />
        <div class="input-error" id="civitaiModelUrlError"></div>
        <button class="confirm-btn" id="confirmRelinkBtn"></button>
      </div>
    `;

    const { LoraContextMenu } = await import('../../../static/js/components/ContextMenu/LoraContextMenu.js');
    const contextMenu = new LoraContextMenu();

    const card = document.createElement('div');
    card.className = 'model-card';
    card.dataset.filepath = '/models/test.safetensors';
    document.body.appendChild(card);

    contextMenu.showMenu(100, 100, card);
    contextMenu.showRelinkCivitaiModal();

    document.getElementById('civitaiModelUrl').value = 'https://example.com/models/123456';
    await contextMenu._boundRelinkHandler();

    expect(document.getElementById('civitaiModelUrlError').textContent)
      .toBe('Invalid URL format. Expected: https://civitai.com/models/{modelId} or https://civarchive.com/models/{modelId}');
    expect(global.fetch).not.toHaveBeenCalled();
    expect(modalManagerMock.closeModal).not.toHaveBeenCalled();
  });

  it('posts a valid CivitArchive URL to the relink endpoint with the civarchive source', async () => {
    document.body.innerHTML = `
      <div id="loraContextMenu" class="context-menu"></div>
      <div id="relinkCivitaiModal" class="modal">
        <input type="text" id="civitaiModelUrl" />
        <div class="input-error" id="civitaiModelUrlError"></div>
        <button class="confirm-btn" id="confirmRelinkBtn"></button>
      </div>
    `;

    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true }),
    }));

    const { LoraContextMenu } = await import('../../../static/js/components/ContextMenu/LoraContextMenu.js');
    const contextMenu = new LoraContextMenu();

    const card = document.createElement('div');
    card.className = 'model-card';
    card.dataset.filepath = '/models/test.safetensors';
    document.body.appendChild(card);

    contextMenu.showMenu(100, 100, card);
    contextMenu.showRelinkCivitaiModal();

    document.getElementById('civitaiModelUrl').value = 'https://civarchive.com/models/123456?modelVersionId=789012';
    await contextMenu._boundRelinkHandler();
    await flushAsyncTasks();

    expect(modalManagerMock.closeModal).toHaveBeenCalledWith('relinkCivitaiModal');
    expect(loadingManagerStub.showSimpleLoading).toHaveBeenCalledWith('Re-linking via CivitArchive...');
    expect(global.fetch).toHaveBeenCalledWith('/api/lm/loras/relink-civitai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file_path: '/models/test.safetensors',
        model_id: '123456',
        model_version_id: '789012',
        source: 'civarchive',
      }),
    });
    expect(showToastMock).toHaveBeenCalledWith('toast.contextMenu.linkCivArchSuccess', {}, 'success');
    expect(resetAndReloadMock).toHaveBeenCalledTimes(1);
    expect(loadingManagerStub.hide).toHaveBeenCalled();
  });

  it('posts a Civitai URL without a source key so backend defaults apply', async () => {
    document.body.innerHTML = `
      <div id="loraContextMenu" class="context-menu"></div>
      <div id="relinkCivitaiModal" class="modal">
        <input type="text" id="civitaiModelUrl" />
        <div class="input-error" id="civitaiModelUrlError"></div>
        <button class="confirm-btn" id="confirmRelinkBtn"></button>
      </div>
    `;

    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true }),
    }));

    const { LoraContextMenu } = await import('../../../static/js/components/ContextMenu/LoraContextMenu.js');
    const contextMenu = new LoraContextMenu();

    const card = document.createElement('div');
    card.className = 'model-card';
    card.dataset.filepath = '/models/test.safetensors';
    document.body.appendChild(card);

    contextMenu.showMenu(100, 100, card);
    contextMenu.showRelinkCivitaiModal();

    document.getElementById('civitaiModelUrl').value = 'https://civitai.com/models/65423?modelVersionId=777';
    await contextMenu._boundRelinkHandler();
    await flushAsyncTasks();

    expect(global.fetch).toHaveBeenCalledWith('/api/lm/loras/relink-civitai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file_path: '/models/test.safetensors',
        model_id: '65423',
        model_version_id: '777',
      }),
    });
    expect(showToastMock).toHaveBeenCalledWith('toast.contextMenu.relinkSuccess', {}, 'success');
  });

  it('patches the re-linked card in place instead of reloading the grid', async () => {
    document.body.innerHTML = `
      <div id="loraContextMenu" class="context-menu"></div>
      <div id="relinkCivitaiModal" class="modal">
        <input type="text" id="civitaiModelUrl" />
        <div class="input-error" id="civitaiModelUrlError"></div>
        <button class="confirm-btn" id="confirmRelinkBtn"></button>
      </div>
    `;

    const updatedEntry = {
      file_path: '/models/test.safetensors',
      model_name: 'Relinked Model',
      base_model: 'Illustrious',
      civitai: { id: 777, modelId: 65423, name: 'Relinked Model' },
    };
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, metadata: updatedEntry }),
    }));
    stateStub.virtualScroller.updateSingleItem.mockReturnValue(true);

    const { LoraContextMenu } = await import('../../../static/js/components/ContextMenu/LoraContextMenu.js');
    const contextMenu = new LoraContextMenu();

    const card = document.createElement('div');
    card.className = 'model-card';
    card.dataset.filepath = '/models/test.safetensors';
    document.body.appendChild(card);

    contextMenu.showMenu(100, 100, card);
    contextMenu.showRelinkCivitaiModal();

    document.getElementById('civitaiModelUrl').value = 'https://civitai.com/models/65423?modelVersionId=777';
    await contextMenu._boundRelinkHandler();
    await flushAsyncTasks();

    expect(stateStub.virtualScroller.updateSingleItem).toHaveBeenCalledWith(
      '/models/test.safetensors',
      updatedEntry
    );
    // A reload would scroll back to the top and drop the loaded pages.
    expect(resetAndReloadMock).not.toHaveBeenCalled();
  });

  it('falls back to a grid reload when the re-linked card is not in the list', async () => {
    document.body.innerHTML = `
      <div id="loraContextMenu" class="context-menu"></div>
      <div id="relinkCivitaiModal" class="modal">
        <input type="text" id="civitaiModelUrl" />
        <div class="input-error" id="civitaiModelUrlError"></div>
        <button class="confirm-btn" id="confirmRelinkBtn"></button>
      </div>
    `;

    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        success: true,
        metadata: { file_path: '/models/test.safetensors', model_name: 'Relinked Model' },
      }),
    }));
    stateStub.virtualScroller.updateSingleItem.mockReturnValue(false);

    const { LoraContextMenu } = await import('../../../static/js/components/ContextMenu/LoraContextMenu.js');
    const contextMenu = new LoraContextMenu();

    const card = document.createElement('div');
    card.className = 'model-card';
    card.dataset.filepath = '/models/test.safetensors';
    document.body.appendChild(card);

    contextMenu.showMenu(100, 100, card);
    contextMenu.showRelinkCivitaiModal();

    document.getElementById('civitaiModelUrl').value = 'https://civitai.com/models/65423?modelVersionId=777';
    await contextMenu._boundRelinkHandler();
    await flushAsyncTasks();

    expect(stateStub.virtualScroller.updateSingleItem).toHaveBeenCalled();
    expect(resetAndReloadMock).toHaveBeenCalledTimes(1);
  });

  it('reloads when patching the re-linked card throws', async () => {
    document.body.innerHTML = `
      <div id="loraContextMenu" class="context-menu"></div>
      <div id="relinkCivitaiModal" class="modal">
        <input type="text" id="civitaiModelUrl" />
        <div class="input-error" id="civitaiModelUrlError"></div>
        <button class="confirm-btn" id="confirmRelinkBtn"></button>
      </div>
    `;

    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        success: true,
        metadata: { file_path: '/models/test.safetensors', model_name: 'Relinked Model' },
      }),
    }));
    stateStub.virtualScroller.updateSingleItem.mockImplementation(() => {
      throw new Error('card is gone');
    });

    const { LoraContextMenu } = await import('../../../static/js/components/ContextMenu/LoraContextMenu.js');
    const contextMenu = new LoraContextMenu();

    const card = document.createElement('div');
    card.className = 'model-card';
    card.dataset.filepath = '/models/test.safetensors';
    document.body.appendChild(card);

    contextMenu.showMenu(100, 100, card);
    contextMenu.showRelinkCivitaiModal();

    document.getElementById('civitaiModelUrl').value = 'https://civitai.com/models/65423';
    await contextMenu._boundRelinkHandler();
    await flushAsyncTasks();

    // The re-link itself succeeded, so no failure toast may be raised.
    expect(showToastMock).not.toHaveBeenCalledWith(
      'toast.contextMenu.relinkFailed',
      expect.anything(),
      'error'
    );
    expect(resetAndReloadMock).toHaveBeenCalledTimes(1);
  });

  it('reloads when a re-link returns no card entry', async () => {
    document.body.innerHTML = `
      <div id="loraContextMenu" class="context-menu"></div>
      <div id="relinkCivitaiModal" class="modal">
        <input type="text" id="civitaiModelUrl" />
        <div class="input-error" id="civitaiModelUrlError"></div>
        <button class="confirm-btn" id="confirmRelinkBtn"></button>
      </div>
    `;

    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true }),
    }));

    const { LoraContextMenu } = await import('../../../static/js/components/ContextMenu/LoraContextMenu.js');
    const contextMenu = new LoraContextMenu();

    const card = document.createElement('div');
    card.className = 'model-card';
    card.dataset.filepath = '/models/test.safetensors';
    document.body.appendChild(card);

    contextMenu.showMenu(100, 100, card);
    contextMenu.showRelinkCivitaiModal();

    document.getElementById('civitaiModelUrl').value = 'https://civitai.com/models/65423';
    await contextMenu._boundRelinkHandler();
    await flushAsyncTasks();

    expect(stateStub.virtualScroller.updateSingleItem).not.toHaveBeenCalled();
    expect(resetAndReloadMock).toHaveBeenCalledTimes(1);
  });

  it('links an external model source without reloading the grid', async () => {
    document.body.innerHTML = `
      <div id="loraContextMenu" class="context-menu"></div>
      <div id="linkHfModal" class="modal">
        <input type="text" id="hfModelUrl" />
        <div class="input-error" id="hfModelUrlError"></div>
        <button class="confirm-btn" id="confirmLinkHfBtn"></button>
        <div id="hfSupportedSources"></div>
      </div>
    `;

    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        success: true,
        source_url: 'https://huggingface.co/owner/repo',
        source_platform: 'huggingface',
        hf_url: 'https://huggingface.co/owner/repo',
      }),
    }));
    stateStub.virtualScroller.updateSingleItem.mockReturnValue(true);

    const { LoraContextMenu } = await import('../../../static/js/components/ContextMenu/LoraContextMenu.js');
    const contextMenu = new LoraContextMenu();

    const card = document.createElement('div');
    card.className = 'model-card';
    card.dataset.filepath = '/models/test.safetensors';
    document.body.appendChild(card);

    contextMenu.showMenu(100, 100, card);
    contextMenu.showLinkHfModal();

    document.getElementById('hfModelUrl').value = 'https://huggingface.co/owner/repo';
    await contextMenu._boundLinkHfHandler();
    await flushAsyncTasks();

    expect(stateStub.virtualScroller.updateSingleItem).toHaveBeenCalledWith(
      '/models/test.safetensors',
      {
        source_url: 'https://huggingface.co/owner/repo',
        source_platform: 'huggingface',
        hf_url: 'https://huggingface.co/owner/repo',
      }
    );
    expect(resetAndReloadMock).not.toHaveBeenCalled();
  });

  it('derives relink endpoint prefixes for all model types', async () => {
    document.body.innerHTML = `
      <div id="loraContextMenu" class="context-menu"></div>
    `;

    const { LoraContextMenu } = await import('../../../static/js/components/ContextMenu/LoraContextMenu.js');
    const contextMenu = new LoraContextMenu();

    contextMenu.modelType = 'lora';
    expect(contextMenu.getModelTypePrefix()).toBe('loras');
    contextMenu.modelType = 'checkpoint';
    expect(contextMenu.getModelTypePrefix()).toBe('checkpoints');
    contextMenu.modelType = 'embedding';
    expect(contextMenu.getModelTypePrefix()).toBe('embeddings');
    contextMenu.modelType = 'unknown';
    expect(contextMenu.getModelTypePrefix()).toBe('loras');
  });
});
