import { modalManager } from './ModalManager.js';
import { showToast, showActionToast, setupAutoNewlineOnPaste } from '../utils/uiHelpers.js';
import { state } from '../state/index.js';
import { LoadingManager } from './LoadingManager.js';
import { getModelApiClient, resetAndReload } from '../api/modelApiFactory.js';
import { DOWNLOAD_ENDPOINTS } from '../api/apiConfig.js';
import { isModelWeightFile } from '../utils/modelFileTypes.js';
import { getStorageItem, setStorageItem } from '../utils/storageHelpers.js';
import { FolderTreeManager } from '../components/FolderTreeManager.js';
import { translate } from '../utils/i18nHelpers.js';
import { MODEL_SUBTYPE_DISPLAY_NAMES } from '../utils/constants.js';
import { buildCivitaiUrl, extractCivitaiModelUrlParts, normalizeCivitaiPageHost, isSupportedCivitaiPageHost } from '../utils/civitaiUtils.js';
import { formatFileSize } from '../utils/formatters.js';
import { showDownloadBatchSummary } from '../components/DownloadBatchSummaryModal.js';
import { openOtherModelsSettings } from '../utils/otherModels.js';
import { findRootOption, resolveRootSelection } from '../utils/rootPaths.js';
import {
    buildModelSourceFilePage,
    detectModelSourceDownloadUrl,
    getModelSource,
    isExternalModelSource,
    isValidSourceId,
} from '../utils/modelSourceHelpers.js';

export class DownloadManager {
    constructor() {
        this.currentVersion = null;
        this.versions = [];
        this.modelInfo = null;
        this.modelVersionId = null;
        this.modelId = null;
        this.source = null;

        this.initialized = false;
        this.selectedFolder = '';
        this.apiClient = null;
        this.useDefaultPath = false;
        // Manual checkpoint/diffusion root override on the location step:
        // null follows the auto classification, true/false is user-picked.
        this._routingOverride = null;
        // Root resolved by download_root_rules for the current version
        // (null = no rule matched; the default root is preselected).
        this._resolvedRoot = null;
        // The download_root_rules rule that matched, for the location-step
        // "routed by rule" hint ({match_type, match} or null).
        this._matchedRule = null;

        // Multi-file selection state: selectedFile stays the first selected
        // file for backward compatibility with single-file flows (#1058).
        this.selectedFile = null;
        this.selectedFiles = [];
        this._lastDownloadError = null;

        // Batch mode state
        this.batchModels = [];
        this.isBatchMode = false;
        this.editingBatchIndex = -1;

        // External repository download state (Hugging Face / ModelScope)
        this.sourcePlatform = 'huggingface';
        this.sourceRepoId = null;
        this.sourceSelectedFiles = [];
        this.sourceRepoCollapsed = {};

        this.loadingManager = new LoadingManager();
        this.folderTreeManager = new FolderTreeManager();
        this.folderClickHandler = null;
        this.updateTargetPath = this.updateTargetPath.bind(this);

        // Bound methods for event handling
        this.handleValidateAndFetchVersions = this.validateAndFetchVersions.bind(this);
        this.handleProceedToLocation = this.proceedToLocation.bind(this);
        this.handleStartDownload = this.startDownload.bind(this);
        this.handleBackToUrl = this.backToUrl.bind(this);
        this.handleBackToVersions = this.backToVersions.bind(this);
        this.handleBackToVersionFromFiles = this.backToVersionFromFiles.bind(this);
        this.handleConfirmFileSelection = this.confirmFileSelection.bind(this);
        this.handleCloseModal = this.closeModal.bind(this);
        this.handleToggleDefaultPath = this.toggleDefaultPath.bind(this);
        this.handleBackToUrlFromBatch = this.backToUrlFromBatch.bind(this);
        this.handleNextFromBatch = this.nextFromBatch.bind(this);


    }

    showDownloadModal() {
        console.log('Showing unified download modal...');

        // Get API client for current page type
        this.apiClient = getModelApiClient();
        const config = this.apiClient.apiConfig.config;

        if (!this.initialized) {
            const modal = document.getElementById('downloadModal');
            if (!modal) {
                console.error('Unified download modal element not found');
                return;
            }
            this.initializeEventHandlers();
            this.initialized = true;
        }

        // Update modal title and labels based on model type
        this.updateModalLabels();

        modalManager.showModal('downloadModal', null, () => {
            this.cleanupFolderBrowser();
        });
        this.resetSteps();

        // Auto-focus on the URL input
        setTimeout(() => {
            const urlInput = document.getElementById('modelUrl');
            if (urlInput) {
                urlInput.focus();
            }
        }, 100);
    }

    initializeEventHandlers() {
        // Button event handlers
        document.getElementById('nextFromUrl').addEventListener('click', this.handleValidateAndFetchVersions);
        document.getElementById('nextFromVersion').addEventListener('click', this.handleProceedToLocation);
        document.getElementById('startDownloadBtn').addEventListener('click', this.handleStartDownload);
        document.getElementById('backToUrlBtn').addEventListener('click', this.handleBackToUrl);
        document.getElementById('backToVersionsBtn').addEventListener('click', this.handleBackToVersions);
        document.getElementById('closeDownloadModal').addEventListener('click', this.handleCloseModal);

        // File selection step buttons
        document.getElementById('backToVersionFromFilesBtn').addEventListener('click', this.handleBackToVersionFromFiles);
        document.getElementById('confirmFileSelection').addEventListener('click', this.handleConfirmFileSelection);

        // Batch preview buttons
        document.getElementById('backToUrlFromBatchBtn').addEventListener('click', this.handleBackToUrlFromBatch);
        document.getElementById('nextFromBatchBtn').addEventListener('click', this.handleNextFromBatch);

        // Default path toggle handler
        document.getElementById('useDefaultPath').addEventListener('change', this.handleToggleDefaultPath);

        // Checkpoint/diffusion routing override toggle (checkpoints page only)
        document.querySelectorAll('#routingOverrideGroup .routing-override-option').forEach(btn => {
            btn.addEventListener('click', () => this.handleRoutingOverrideChange(btn.dataset.routing === 'diffusion'));
        });

        // Auto-append newline after pasting a URL so users can paste multiple URLs in succession
        setupAutoNewlineOnPaste('modelUrl');
    }

    updateModalLabels() {
        const config = this.apiClient.apiConfig.config;

        // Update modal title
        document.getElementById('downloadModalTitle').textContent = translate('modals.download.titleWithType', { type: config.displayName });

        // Update URL label
        document.getElementById('modelUrlLabel').textContent = translate('modals.download.civitaiUrl');

        // Update root selection label
        document.getElementById('modelRootLabel').textContent = translate('modals.download.selectTypeRoot', { type: config.displayName });

        // Update path preview labels
        const pathLabels = document.querySelectorAll('.path-preview label');
        pathLabels.forEach(label => {
            if (label.textContent.includes('Location Preview')) {
                label.textContent = translate('modals.download.locationPreview') + ':';
            }
        });

        // Update initial path text
        const pathText = document.querySelector('#targetPathDisplay .path-text');
        if (pathText) {
            pathText.textContent = translate('modals.download.selectTypeRoot', { type: config.displayName });
        }
    }

    resetSteps() {
        document.querySelectorAll('.download-step').forEach(step => step.style.display = 'none');
        document.getElementById('urlStep').style.display = 'block';
        document.getElementById('modelUrl').value = '';
        document.getElementById('urlError').textContent = '';

        // Clear folder path input
        const folderPathInput = document.getElementById('folderPath');
        if (folderPathInput) {
            folderPathInput.value = '';
        }

        this.currentVersion = null;
        this.versions = [];
        this.modelInfo = null;
        this.modelId = null;
        this.modelVersionId = null;
        this.source = null;
        this.selectedFile = null;
        this.selectedFiles = [];
        this._lastDownloadError = null;
        this._isDiffusionModel = false;
        this._routingOverride = null;

        this.selectedFolder = '';
        this.batchModels = [];
        this.isBatchMode = false;
        this.editingBatchIndex = -1;

        // Clear folder tree selection
        if (this.folderTreeManager) {
            this.folderTreeManager.clearSelection();
        }

        // Reset default path toggle
        this.loadDefaultPathSetting();

        // Reset external repository state
        this.sourcePlatform = 'huggingface';
        this.sourceRepoId = null;
        this.sourceSelectedFiles = [];
        this.sourceRepoCollapsed = {};
    }

    async retrieveVersionsForModel(modelId, source = null) {
        this.versions = await this.apiClient.fetchCivitaiVersions(modelId, source);
        if (!this.versions || !this.versions.length) {
            throw new Error(translate('modals.download.errors.noVersions'));
        }
        return this.versions;
    }

    async validateAndFetchVersions() {
        this.selectedFile = null;
        this.selectedFiles = [];
        const rawText = document.getElementById('modelUrl').value.trim();
        const errorElement = document.getElementById('urlError');
        const urls = rawText.split('\n').map(l => l.trim()).filter(Boolean);
        errorElement.textContent = '';

        if (urls.length === 0) {
            errorElement.textContent = translate('modals.download.errors.invalidUrl');
            return;
        }

        // Detect URL types — all URLs must share the same source type
        const urlTypes = urls.map(u => DownloadManager.detectUrlType(u));
        const isExternalSource = urlTypes.every(
            t => t && (t.type === 'model-source-repo' || t.type === 'model-source-file')
        );
        const isCivitai = urlTypes.every(t => t && t.type === 'civitai');

        if (!isExternalSource && !isCivitai) {
            const allValid = urlTypes.every(t => t !== null);
            if (!allValid) {
                errorElement.textContent = translate('modals.download.errors.invalidUrl');
                return;
            }
            // Mixed sources not supported in one batch
            if (urls.length > 1) {
                errorElement.textContent = translate('modals.download.errors.mixedSources');
                return;
            }
        }

        if (isExternalSource) {
            return this._validateAndFetchExternalRepo(urls, errorElement);
        }

        // --- Original CivitAI flow below ---
        if (urls.length === 1) {
            this.isBatchMode = false;
            try {
                this.loadingManager.showSimpleLoading(translate('modals.download.fetchingVersions'));

                const parsed = await this.resolveModelUrl(urls[0]);
                this.modelId = parsed.modelId;
                this.modelVersionId = parsed.modelVersionId;
                this.source = parsed.source;
                if (!this.modelId) {
                    throw new Error(translate('modals.download.errors.invalidUrl'));
                }

                await this.retrieveVersionsForModel(this.modelId, this.source);

                const requestedVersion = this.modelVersionId
                    ? this.versions.find(v => v.id.toString() === this.modelVersionId)
                    : null;
                const requestedNotDownloadable = requestedVersion
                    && !DownloadManager.isVersionDownloadable(requestedVersion);
                if (this.modelVersionId) {
                    if (requestedNotDownloadable) {
                        this.currentVersion = null;
                        showToast('modals.model.versions.badges.onSiteOnlyTooltip', {}, 'warning');
                    } else {
                        this.currentVersion = requestedVersion;
                    }
                } else {
                    // No explicit version id in the URL → default to the latest downloadable version
                    // (Civitai returns newest first).
                    this.currentVersion = this.versions.find(
                        v => DownloadManager.isVersionDownloadable(v)
                    ) || null;
                }

                if (!this.currentVersion && !requestedNotDownloadable && DownloadManager.parseDownloadUrl(urls[0])) {
                    throw new Error(translate('modals.download.errors.noVersions'));
                }
                const linkedFile = this.getLinkedFile(this.currentVersion, parsed.fileId);
                this.showVersionStep();
                if (linkedFile) {
                    this.showFileSelectionStep(this.currentVersion.id);
                    const checkbox = document.querySelector(`#fileSelectionList input[value="${linkedFile.id}"]`);
                    if (checkbox && !checkbox.disabled) checkbox.checked = true;
                    this._syncFileSelectionState();
                }
            } catch (error) {
                errorElement.textContent = error.message;
            } finally {
                this.loadingManager.hide();
            }
            return;
        }

        // Multi-URL batch mode
        this.isBatchMode = true;
        this.batchModels = [];
        errorElement.textContent = '';

        this.loadingManager.showSimpleLoading(translate('modals.download.fetchingVersions'));
        const seen = new Set();
        const parsed = [];
        for (const url of urls) {
            let result;
            try {
                result = await this.resolveModelUrl(url);
            } catch (error) {
                parsed.push({ url, error: error.message });
                continue;
            }
            if (!result.modelId) {
                parsed.push({ url, error: translate('modals.download.errors.invalidUrl') });
                continue;
            }
            // Dedup by modelId + modelVersionId combo so users can download
            // different versions of the same model (e.g. latest + a specific version)
            const dedupKey = result.modelVersionId
                ? `${result.modelId}:${result.modelVersionId}`
                : result.modelId;
            const fileKey = result.fileId ? `${dedupKey}:${result.fileId}` : dedupKey;
            if (seen.has(fileKey)) continue;
            seen.add(fileKey);
            parsed.push({ url, ...result, error: null });
        }

        if (parsed.length === 0) {
            this.loadingManager.hide();
            errorElement.textContent = translate('modals.download.errors.invalidUrl');
            return;
        }

        let fetched = 0;
        const total = parsed.filter(p => !p.error).length;

        this.batchModels = new Array(parsed.length);

        const fetchPromises = parsed.map(async (item, index) => {
            if (item.error) {
                this.batchModels[index] = { ...item, versions: [], selectedVersion: null };
                return;
            }
            try {
                const versions = await this.apiClient.fetchCivitaiVersions(item.modelId, item.source);
                fetched++;
                this.loadingManager.setStatus(`${fetched}/${total}`);

                let selectedVersion = null;
                if (versions && versions.length > 0) {
                    const firstDownloadable = versions.find(
                        v => DownloadManager.isVersionDownloadable(v)
                    ) || null;
                    if (item.modelVersionId) {
                        const requested = versions.find(v => v.id.toString() === item.modelVersionId);
                        if (!requested && DownloadManager.parseDownloadUrl(item.url)) {
                            throw new Error(translate('modals.download.errors.noVersions'));
                        }
                        if (requested && !DownloadManager.isVersionDownloadable(requested)) {
                            throw new Error(translate('modals.model.versions.badges.onSiteOnlyTooltip'));
                        }
                        selectedVersion = requested || firstDownloadable;
                    } else {
                        selectedVersion = firstDownloadable;
                    }
                    if (!selectedVersion && versions.length > 0) {
                        throw new Error(translate('modals.model.versions.badges.onSiteOnlyTooltip'));
                    }
                }

                const selectedFile = this.getLinkedFile(selectedVersion, item.fileId);
                this.batchModels[index] = { ...item, versions: versions || [], selectedVersion, selectedFile };
            } catch (err) {
                this.batchModels[index] = { ...item, versions: [], selectedVersion: null, error: err.message };
            }
        });

        await Promise.all(fetchPromises);
        this.loadingManager.hide();

        this.showBatchPreviewStep();
    }

    // ---- External repository download flow (Hugging Face / ModelScope) ----

    /**
     * Report a post-transfer stage frame to the progress UI.
     *
     * The backend keeps working after the last byte lands — it indexes the
     * file and reads the model site's API — and announces those stages with
     * `status: 'metadata'`. Without them the bar sits at 100% showing "0 B/s"
     * and the download looks stuck. The stage and platform are machine
     * readable so LoadingManager can localise the wording.
     *
     * @returns {boolean} `true` when the frame was a stage frame.
     */
    _applyMetadataStage(data, updateProgress, completed, name) {
        if (data?.status !== 'metadata') return false;
        updateProgress(100, completed, name, {}, {
            phase: 'metadata',
            stage: data.stage || '',
            platform: data.platform || '',
        });
        return true;
    }

    /** Rendering group key: the same repo on two sites is two groups. */
    _externalGroupKey(item) {
        return `${item.source}:${item.repo || 'unknown'}`;
    }

    _defaultRevisionFor(platform) {
        const source = getModelSource(platform);
        return (source && source.defaultRevision) || '';
    }

    _makeExternalItem(url, info, file) {
        return {
            url,
            source: info.platform,
            platform: info.platform,
            repo: info.repo,
            revision: file.revision || this._defaultRevisionFor(info.platform),
            filename: file.filename,
            displayName: file.filename,
            fileSizeBytes: file.size,
            selectedVersion: true,
            versions: [],
            checked: false,
            error: null,
        };
    }

    /** Fetch a repository's weight files as flat batch items. */
    async _fetchExternalRepoItems(url, info) {
        const revision = this._defaultRevisionFor(info.platform);
        const files = await this.apiClient.fetchModelSourceFiles(
            info.repo, info.platform, revision
        );
        if (!files || files.length === 0) {
            throw new Error(translate('modals.download.errors.noModelFiles'));
        }
        return files.map(file => this._makeExternalItem(url, info, { ...file, revision }));
    }

    async _validateAndFetchExternalRepo(urls, errorElement) {
        if (urls.length === 1) {
            const info = DownloadManager.detectUrlType(urls[0]);
            // Direct file URL → skip file selection, go to location
            if (info.type === 'model-source-file') {
                this.isBatchMode = false;
                this.sourcePlatform = info.platform;
                this.sourceRepoId = info.repo;
                this.sourceSelectedFiles = [info.filename];
                this.source = info.platform;
                this.proceedToLocation();
                return;
            }
            // Repo URL → fetch file list and convert to batch items
            try {
                this.loadingManager.showSimpleLoading(translate('modals.download.fetchingRepoFiles'));
                this.isBatchMode = true;
                this.batchModels = await this._fetchExternalRepoItems(urls[0], info);
                this.source = info.platform;
                this.showBatchPreviewStep();
            } catch (err) {
                errorElement.textContent = err.message;
            } finally {
                this.loadingManager.hide();
            }
            return;
        }

        // Multiple URLs → batch mode: flatten all files from all repos
        this.isBatchMode = true;
        this.batchModels = [];
        this.loadingManager.showSimpleLoading(translate('modals.download.fetchingRepoFiles'));

        for (const url of urls) {
            const info = DownloadManager.detectUrlType(url);
            if (!info) {
                this.batchModels.push({ url, error: 'Invalid URL', versions: [], selectedVersion: null });
                continue;
            }
            this.source = info.platform;
            if (info.type === 'model-source-file') {
                this.batchModels.push(this._makeExternalItem(url, info, {
                    filename: info.filename,
                    revision: info.revision,
                }));
            } else if (info.type === 'model-source-repo') {
                try {
                    this.batchModels.push(...await this._fetchExternalRepoItems(url, info));
                } catch (err) {
                    this.batchModels.push({ url, error: err.message, versions: [], selectedVersion: null });
                }
            }
        }

        this.loadingManager.hide();
        this.showBatchPreviewStep();
    }

    async fetchVersionsForCurrentModel() {
        const errorElement = document.getElementById('urlError');
        if (errorElement) {
            errorElement.textContent = '';
        }
        try {
            this.loadingManager.showSimpleLoading(translate('modals.download.fetchingVersions'));
            await this.retrieveVersionsForModel(this.modelId, this.source);
            if (this.modelVersionId) {
                const requested = this.versions.find(v => v.id.toString() === this.modelVersionId);
                if (requested && !DownloadManager.isVersionDownloadable(requested)) {
                    this.currentVersion = null;
                    showToast('modals.model.versions.badges.onSiteOnlyTooltip', {}, 'warning');
                } else {
                    this.currentVersion = requested;
                }
            } else {
                // No explicit version id → default to the latest downloadable version
                this.currentVersion = this.versions.find(
                    v => DownloadManager.isVersionDownloadable(v)
                ) || null;
            }
            this.showVersionStep();
        } catch (error) {
            if (errorElement) {
                errorElement.textContent = error.message;
            }
        } finally {
            this.loadingManager.hide();
        }
    }

    static parseDownloadUrl(url) {
        try {
            const parsed = new URL(url);
            if (!['http:', 'https:'].includes(parsed.protocol)
                || !isSupportedCivitaiPageHost(parsed.hostname)) return null;
            const match = parsed.pathname.match(/^\/api\/download\/models\/(\d+)\/?$/);
            if (!match) return null;
            const fileId = parsed.searchParams.get('fileId');
            if (fileId !== null && !/^\d+$/.test(fileId)) return null;
            return { modelVersionId: match[1], fileId };
        } catch {
            return null;
        }
    }

    async resolveModelUrl(url) {
        const download = DownloadManager.parseDownloadUrl(url);
        if (!download) return DownloadManager.parseModelUrl(url);
        const version = await this.apiClient.fetchCivitaiModelByVersion(download.modelVersionId);
        if (!version?.modelId) {
            throw new Error(translate('modals.download.errors.noVersions'));
        }
        return { ...download, modelId: String(version.modelId), source: null };
    }

    getLinkedFile(version, fileId) {
        if (!fileId) return null;
        const file = this._getWeightFiles(version).find(f => String(f.id) === fileId);
        if (file) return file;
        const existsAsNonWeightFile = (version?.files || []).some(f => String(f.id) === fileId);
        if (existsAsNonWeightFile) {
            throw new Error(translate('modals.download.errors.linkedFileNotWeightFile', { fileId },
                `File ${fileId} is not a downloadable model file.`));
        }
        throw new Error(translate('modals.download.errors.linkedFileNotFound', { fileId },
            `File ${fileId} was not found in the requested model version.`));
    }

    static isVersionDownloadable(version) {
        if (!version) return false;
        if (version.canDownload === true) return true;
        if (!version.usageControl) return true;
        return version.usageControl === 'Download';
    }

    static parseModelUrl(url) {
        const civarchiveMatch = url.match(/https?:\/\/(?:www\.)?(?:civitaiarchive|civarchive)\.com\/models\/(\d+)/i);
        if (civarchiveMatch) {
            const versionMatch = url.match(/modelVersionId=(\d+)/i);
            return {
                modelId: civarchiveMatch[1],
                modelVersionId: versionMatch ? versionMatch[1] : null,
                source: 'civarchive',
            };
        }

        const { modelId, modelVersionId } = extractCivitaiModelUrlParts(url);
        if (modelId) {
            return { modelId, modelVersionId, source: null };
        }

        return { modelId: null, modelVersionId: null, source: null };
    }

    /**
     * Detect the source type of a download URL.
     * @param {string} url
     * @returns {{ type: string, repo?: string, filename?: string, revision?: string } | null}
     *   type: 'civitai' | 'civarchive' | 'model-source-file' | 'model-source-repo'
     *         | 'direct-http'
     */
    static detectUrlType(url) {
        const trimmed = url.trim();
        if (!trimmed) return null;

        if (DownloadManager.parseDownloadUrl(trimmed)) return { type: 'civitai' };

        // CivitAI — matches civitai.com, civitai.red, civitai.green, etc.
        if (/civitai\.(?:com|red|green)\/models\//i.test(trimmed) || /civitaiarchive|civarchive/i.test(trimmed)) {
            // Will be parsed by existing CivitAI logic
            return { type: 'civitai' };
        }

        // External model sources (Hugging Face / ModelScope). Repository URLs
        // list every weight file; resolve URLs point at one file. Both are
        // recognised through the shared registry, so adding a site is a
        // registry change rather than a change here.
        const sourceInfo = detectModelSourceDownloadUrl(trimmed);
        if (sourceInfo) {
            // Reject path-traversal patterns like "../.." or "user/.."
            if (!isValidSourceId(sourceInfo.platform, sourceInfo.repo)) {
                return null;
            }
            return {
                type: sourceInfo.kind === 'file' ? 'model-source-file' : 'model-source-repo',
                platform: sourceInfo.platform,
                repo: sourceInfo.repo,
                ...(sourceInfo.kind === 'file'
                    ? { revision: sourceInfo.revision, filename: sourceInfo.filename }
                    : {}),
            };
        }

        // Direct HTTP(S) URL (non model-source)
        if (/^https?:\/\//i.test(trimmed)) {
            return { type: 'direct-http' };
        }

        return null;
    }

    extractModelId(url) {
        const result = DownloadManager.parseModelUrl(url);
        this.modelVersionId = result.modelVersionId;
        this.source = result.source;
        return result.modelId;
    }

    async openForModelVersion(modelType, modelId, versionId = null) {
        try {
            this.apiClient = getModelApiClient(modelType);
        } catch (error) {
            this.apiClient = getModelApiClient();
        }

        this.showDownloadModal();

        this.modelId = modelId ? modelId.toString() : null;
        this.modelVersionId = versionId ? versionId.toString() : null;
        this.source = null;

        if (!this.modelId) {
            return;
        }

        await this.fetchVersionsForCurrentModel();
    }

    /**
     * Open the download modal directly on the file-selection step for a
     * specific model version (#1058). Used by entry points (e.g.
     * ModelVersionsTab) whose version payloads lack per-file downloaded
     * state, so the full versions payload is fetched here first.
     */
    async openFileSelectionForVersion(modelType, modelId, versionId, { source = null } = {}) {
        try {
            this.apiClient = getModelApiClient(modelType);
        } catch (error) {
            this.apiClient = getModelApiClient();
        }

        this.showDownloadModal();

        this.modelId = modelId ? modelId.toString() : null;
        this.modelVersionId = versionId ? versionId.toString() : null;
        this.source = source;

        if (!this.modelId) {
            return;
        }

        try {
            this.loadingManager.showSimpleLoading(translate('modals.download.fetchingVersions'));
            await this.retrieveVersionsForModel(this.modelId, this.source);
        } catch (error) {
            showToast('toast.downloads.loadError', { message: error.message }, 'error');
            return;
        } finally {
            this.loadingManager.hide();
        }

        const version = this.versions.find(v => v.id.toString() === this.modelVersionId);
        if (!version) {
            console.warn('[download] openFileSelectionForVersion: version %s not found for model %s',
                this.modelVersionId, this.modelId);
            this.showVersionStep();
            return;
        }
        if (!DownloadManager.isVersionDownloadable(version)) {
            this.currentVersion = null;
            showToast('modals.model.versions.badges.onSiteOnlyTooltip', {}, 'warning');
            this.showVersionStep();
            return;
        }

        const hasRemainingFiles = this._getWeightFiles(version).length > 1
            && this._getRemainingFiles(version).length > 0;

        if (hasRemainingFiles) {
            this.showFileSelectionStep(version.id);
            return;
        }

        // Nothing left to download for this version (single file or all
        // files already in the library) — fall back to the version step.
        if (version.existsLocally) {
            showToast('toast.loras.versionExists', {}, 'info');
        }
        this.currentVersion = version;
        this.showVersionStep();
    }

    showVersionStep() {
        document.getElementById('urlStep').style.display = 'none';
        document.getElementById('versionStep').style.display = 'block';

        const versionList = document.getElementById('versionList');
        const newList = versionList.cloneNode(false);
        versionList.parentNode.replaceChild(newList, versionList);

        newList.innerHTML = this.versions.map(version => {
            const firstImage = version.images?.find(img => !img.url.endsWith('.mp4'));
            const thumbnailUrl = firstImage ? firstImage.url : '/loras_static/images/no-preview.png';

            const modelFiles = (version.files || []).filter(f => isModelWeightFile(f.type));
            const primaryFile = modelFiles.find(f => f.primary) || modelFiles[0] || {};
            const fileSize = version.modelSizeKB ?
                (version.modelSizeKB / 1024).toFixed(2) :
                ((primaryFile.sizeKB || 0) / 1024).toFixed(2);

            const existsLocally = version.existsLocally;
            const hasBeenDownloaded = version.hasBeenDownloaded && !existsLocally;
            const localPath = version.localPath;
            const isEarlyAccess = version.availability === 'EarlyAccess';
            const isDownloadable = DownloadManager.isVersionDownloadable(version);
            const generationOnlyTooltip = translate('modals.model.versions.badges.onSiteOnlyTooltip');

            let earlyAccessBadge = '';
            if (isEarlyAccess) {
                earlyAccessBadge = `
                    <div class="early-access-badge" title="${translate('modals.download.earlyAccessTooltip')}">
                        <i class="fas fa-clock"></i> ${translate('modals.download.earlyAccess')}
                    </div>
                `;
            }
            const generationOnlyBadge = !isDownloadable
                ? `<div class="generation-only-badge" title="${generationOnlyTooltip.replace(/"/g, '&quot;')}">
                        <i class="fas fa-ban"></i> ${translate('modals.model.versions.badges.onSiteOnly')}
                    </div>`
                : '';

            let localStatus = '';
            if (existsLocally) {
                localStatus = `<div class="local-badge">
                    <i class="fas fa-check"></i> ${translate('modals.download.inLibrary')}
                    <div class="local-path">${localPath || ''}</div>
                 </div>`;
            } else if (hasBeenDownloaded) {
                const downloadedTooltip = translate(
                    'modals.download.downloadedTooltip',
                    {},
                    'Previously downloaded, but it is not currently in your library.'
                );
                localStatus = `<div class="downloaded-badge" title="${downloadedTooltip.replace(/"/g, '&quot;')}">
                    <i class="fas fa-history"></i> ${translate('modals.download.downloaded', {}, 'Downloaded')}
                 </div>`;
            }

            // Always offer the file-selection entry for multi-file versions,
            // even when the version is already (partially) in the library, so
            // remaining files can still be downloaded (#1058).
            const fileBadge = isDownloadable && modelFiles.length > 1
                ? `<span class="file-select-badge" data-version-id="${version.id}">
                     <i class="fas fa-th-list"></i> ${modelFiles.length} ${translate('modals.download.fileSelection.files')} <i class="fas fa-chevron-right badge-arrow"></i>
                   </span>`
                : '';

            return `
                <div class="version-item ${this.currentVersion?.id === version.id ? 'selected' : ''} 
                     ${existsLocally ? 'exists-locally' : ''} 
                     ${isEarlyAccess ? 'is-early-access' : ''}
                     ${!isDownloadable ? 'generation-only' : ''}"
                     data-version-id="${version.id}"
                     ${!isDownloadable ? `title="${generationOnlyTooltip.replace(/"/g, '&quot;')}"` : ''}>
                    <div class="version-thumbnail">
                        <img src="${thumbnailUrl}" alt="${translate('modals.download.versionPreview')}">
                    </div>
                    <div class="version-content">
                        <div class="version-header">
                            <h3>${version.name}</h3>
                            ${localStatus}
                        </div>
                        <div class="version-info">
                            ${version.baseModel ? `<div class="base-model">${version.baseModel}</div>` : ''}
                            ${earlyAccessBadge}
                            ${generationOnlyBadge}
                        </div>
                        <div class="version-meta">
                            <span><i class="fas fa-calendar"></i> ${new Date(version.createdAt).toLocaleDateString()}</span>
                            <span><i class="fas fa-file-archive"></i> ${fileSize} MB</span>
                            ${fileBadge}
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        // Add click handlers for version selection and file badge
        newList.addEventListener('click', (event) => {
            const badge = event.target.closest('.file-select-badge');
            if (badge) {
                event.stopPropagation();
                const versionId = badge.dataset.versionId;
                const version = this.versions.find(v => v.id.toString() === versionId.toString());
                if (!DownloadManager.isVersionDownloadable(version)) {
                    showToast('modals.model.versions.badges.onSiteOnlyTooltip', {}, 'warning');
                    return;
                }
                this.selectVersion(versionId);
                this.showFileSelectionStep(versionId);
                return;
            }
            const versionItem = event.target.closest('.version-item');
            if (versionItem) {
                this.selectVersion(versionItem.dataset.versionId);
            }
        });

        // Auto-select the version if there's only one downloadable version
        if (this.currentVersion) {
            this.currentVersion = DownloadManager.isVersionDownloadable(this.currentVersion)
                ? this.currentVersion
                : null;
        }
        if (this.versions.length === 1 && !this.currentVersion
            && DownloadManager.isVersionDownloadable(this.versions[0])) {
            this.selectVersion(this.versions[0].id.toString());
        }

        this.updateNextButtonState();
    }

    selectVersion(versionId) {
        const version = this.versions.find(v => v.id.toString() === versionId.toString());
        if (!version) return;
        if (!DownloadManager.isVersionDownloadable(version)) {
            showToast('modals.model.versions.badges.onSiteOnlyTooltip', {}, 'warning');
            return;
        }
        if (String(this.currentVersion?.id) !== String(versionId)) {
            this.selectedFile = null;
            this.selectedFiles = [];
        }
        this.currentVersion = version;

        document.querySelectorAll('.version-item').forEach(item => {
            item.classList.toggle('selected', item.dataset.versionId === versionId);
        });

        this.updateNextButtonState();
    }

    updateNextButtonState() {
        const nextButton = document.getElementById('nextFromVersion');
        if (!nextButton) return;

        const version = this.currentVersion;
        const existsLocally = version?.existsLocally;
        if (!version || !DownloadManager.isVersionDownloadable(version)) {
            nextButton.disabled = true;
            nextButton.classList.add('disabled');
            nextButton.textContent = version
                ? translate('modals.model.versions.badges.onSiteOnly')
                : translate('common.actions.next');
            return;
        }
        // A partially downloaded multi-file version still has downloadable
        // files, so Next routes into the file dialog instead of blocking (#1058).
        const hasRemainingFiles = this._getWeightFiles(version).length > 1
            && this._getRemainingFiles(version).length > 0;

        if (existsLocally && !hasRemainingFiles) {
            nextButton.disabled = true;
            nextButton.classList.add('disabled');
            nextButton.textContent = translate('modals.download.alreadyInLibrary');
        } else {
            nextButton.disabled = false;
            nextButton.classList.remove('disabled');
            nextButton.textContent = translate('common.actions.next');
        }
    }

    _getWeightFiles(version) {
        return (version?.files || []).filter(f => isModelWeightFile(f.type));
    }

    _getRemainingFiles(version) {
        const downloadedIds = new Set(
            (version?.downloadedFiles || []).map(f => String(f.fileId))
        );
        return this._getWeightFiles(version).filter(f => !downloadedIds.has(String(f.id)));
    }

    // Files of type UNet / Diffusion Model are routed to the diffusion_model
    // root while regular files go to the model-type root, so a single
    // multi-file selection session must stay within one routing group.
    _getFileRoutingGroup(file) {
        return (file.type === 'UNet' || file.type === 'Diffusion Model') ? 'diffusion' : 'model';
    }

    showFileSelectionStep(versionId) {
        const version = this.versions.find(v => v.id.toString() === versionId.toString());
        if (!version) return;
        if (!DownloadManager.isVersionDownloadable(version)) {
            showToast('modals.model.versions.badges.onSiteOnlyTooltip', {}, 'warning');
            return;
        }

        this.currentVersion = version;
        // Start each file-selection session with a clean selection
        this.selectedFiles = [];
        this.selectedFile = null;
        const modelFiles = this._getWeightFiles(version);
        const downloadedIds = new Set(
            (version.downloadedFiles || []).map(f => String(f.fileId))
        );

        // Hide every other step — this dialog can be entered directly from
        // entry points like ModelVersionsTab, where the URL step would
        // otherwise remain visible (#1058).
        document.querySelectorAll('.download-step').forEach(step => step.style.display = 'none');
        document.getElementById('fileSelectionStep').style.display = 'block';

        const nameEl = document.getElementById('fileSelectionVersionName');
        if (nameEl) {
            nameEl.textContent = `${version.name} · ${version.baseModel || ''}`;
        }

        const container = document.getElementById('fileSelectionList');
        container.innerHTML = modelFiles.map(file => {
            const meta = file.metadata || {};
            const sizeGB = file.sizeKB ? (file.sizeKB / (1024 * 1024)).toFixed(2) : '--';
            const isDownloaded = downloadedIds.has(String(file.id));

            const tags = [];
            if (isDownloaded) {
                tags.push(`<span class="file-tag in-library">${translate('modals.download.fileSelection.inLibrary', {}, 'In Library')}</span>`);
            }
            if (meta.size) tags.push(`<span class="file-tag size">${meta.size}</span>`);
            if (meta.format) tags.push(`<span class="file-tag format">${meta.format}</span>`);
            if (meta.fp) tags.push(`<span class="file-tag fp">${meta.fp}</span>`);

            const fileName = file.name || '';

            return `
                <div class="file-option ${isDownloaded ? 'disabled' : ''}" data-file-id="${file.id}">
                    <div class="file-option-radio">
                        <input type="checkbox" name="fileSelection" value="${file.id}" ${isDownloaded ? 'disabled' : ''}>
                    </div>
                    <div class="file-option-info">
                        <div class="file-option-tags">
                            ${tags.join(' ')}
                        </div>
                        <div class="file-option-name">${fileName}</div>
                    </div>
                    <div class="file-option-size">${sizeGB} GB</div>
                </div>
            `;
        }).join('');

        container.querySelectorAll('.file-option').forEach(el => {
            el.addEventListener('click', (event) => {
                // Already-downloaded files stay disabled regardless
                if (el.classList.contains('disabled')) {
                    event.preventDefault();
                    return;
                }
                const checkbox = el.querySelector('input[type="checkbox"]');
                if (!checkbox || checkbox.disabled) {
                    event.preventDefault();
                    return;
                }
                // Clicking the checkbox directly toggles natively; clicking
                // anywhere else on the option toggles it programmatically.
                if (event.target !== checkbox) {
                    checkbox.checked = !checkbox.checked;
                }
                this._syncFileSelectionState();
            });
        });
    }

    // Sync this.selectedFiles with the DOM checkboxes and enforce the
    // mixed-type routing guard by disabling the other routing group.
    _syncFileSelectionState() {
        const container = document.getElementById('fileSelectionList');
        if (!container || !this.currentVersion) return;

        const checkedValues = new Set(
            Array.from(container.querySelectorAll('input[type="checkbox"]:checked'))
                .map(cb => cb.value)
        );
        const modelFiles = this._getWeightFiles(this.currentVersion);
        this.selectedFiles = modelFiles.filter(f => checkedValues.has(f.id.toString()));
        this.selectedFile = this.selectedFiles[0] || null;

        const activeGroup = this.selectedFiles.length > 0
            ? this._getFileRoutingGroup(this.selectedFiles[0])
            : null;

        container.querySelectorAll('.file-option').forEach(el => {
            const checkbox = el.querySelector('input[type="checkbox"]');
            if (!checkbox || el.classList.contains('disabled')) return;

            const file = modelFiles.find(f => f.id.toString() === el.dataset.fileId);
            const groupBlocked = activeGroup !== null
                && file
                && this._getFileRoutingGroup(file) !== activeGroup
                && !checkbox.checked;

            el.classList.toggle('selected', checkbox.checked);
            el.classList.toggle('group-disabled', groupBlocked);
            checkbox.disabled = groupBlocked;
        });
    }

    confirmFileSelection() {
        const version = this.currentVersion;
        if (!version) {
            console.warn('[download] confirmFileSelection: no currentVersion set');
            return;
        }

        // Sync from the DOM first so programmatically checked boxes count too
        this._syncFileSelectionState();

        if (this.selectedFiles.length === 0) {
            console.warn('[download] confirmFileSelection: no file selected');
            showToast('toast.loras.pleaseSelectFile', {}, 'error');
            return;
        }

        console.log('[download] confirmFileSelection: %d file(s) selected — %o',
            this.selectedFiles.length,
            this.selectedFiles.map(f => ({ id: f.id, name: f.name, type: f.type })));

        document.getElementById('fileSelectionStep').style.display = 'none';
        document.getElementById('downloadLocationStep').style.display = 'block';
        this.proceedToLocationContent();
    }

    backToVersionFromFiles() {
        document.getElementById('fileSelectionStep').style.display = 'none';
        document.getElementById('versionStep').style.display = 'block';
    }

    async proceedToLocation() {
        // If editing a batch item's version, save and return to batch preview
        if (this.isBatchMode && this.editingBatchIndex >= 0) {
            if (this.currentVersion) {
                this.batchModels[this.editingBatchIndex].selectedVersion = this.currentVersion;
            }
            this.editingBatchIndex = -1;
            document.getElementById('versionStep').style.display = 'none';
            this.showBatchPreviewStep();
            return;
        }

        // In single-URL mode, validate version selection (skip for HF)
        if (!this.isBatchMode && !isExternalModelSource(this.source)) {
            if (!this.currentVersion) {
                showToast('toast.loras.pleaseSelectVersion', {}, 'error');
                return;
            }
            if (!DownloadManager.isVersionDownloadable(this.currentVersion)) {
                showToast('modals.model.versions.badges.onSiteOnlyTooltip', {}, 'warning');
                return;
            }
            if (this.currentVersion.existsLocally) {
                // Multi-file versions with remaining undownloaded files route
                // into the file dialog instead of being blocked outright (#1058).
                if (this._getWeightFiles(this.currentVersion).length > 1
                    && this._getRemainingFiles(this.currentVersion).length > 0) {
                    this.showFileSelectionStep(this.currentVersion.id);
                    return;
                }
                showToast('toast.loras.versionExists', {}, 'info');
                return;
            }
        }

        document.querySelectorAll('.download-step').forEach(step => step.style.display = 'none');
        document.getElementById('downloadLocationStep').style.display = 'block';
        await this.proceedToLocationContent();
    }

    async proceedToLocationContent() {

        try {
            this._resolvedRoot = null;
            this._matchedRule = null;
            this._isDiffusionModel = await this._resolveIsDiffusionModel();
            this._otherSubType = await this._resolveOtherSubType();
            this._resolvedRoot = await this._resolveRuleRoot();
            // Each location-step entry starts from the auto classification;
            // the user can override it via the checkpoint/diffusion toggle.
            this._routingOverride = null;
            this._syncRoutingOverrideToggle();

            await this._populateModelRoots();

            // Set autocomplete="off" on folderPath input
            const folderPathInput = document.getElementById('folderPath');
            if (folderPathInput) {
                folderPathInput.setAttribute('autocomplete', 'off');
            }

            // Initialize folder tree
            await this.initializeFolderTree();

            // Setup folder tree manager
            this.folderTreeManager.init({
                onPathChange: (path) => {
                    this.selectedFolder = path;
                    this.updateTargetPath();
                }
            });

            // Setup model root change handler
            const modelRoot = document.getElementById('modelRoot');
            modelRoot.addEventListener('change', async () => {
                await this.initializeFolderTree();
                this.updateTargetPath();
            });

            // Load default path setting for current model type
            this.loadDefaultPathSetting();

            this.updateTargetPath();
        } catch (error) {
            showToast('toast.downloads.loadError', { message: error.message }, 'error');
        }
    }

    /**
     * Effective checkpoint/diffusion routing for the location step: the
     * user's manual override when set, otherwise the auto classification.
     */
    _getEffectiveIsDiffusionModel() {
        return this._routingOverride ?? this._isDiffusionModel;
    }

    /**
     * Fetch the root list for the effective routing group and repopulate
     * the root dropdown, preselecting the matching default root and
     * updating the root label.
     */
    async _populateModelRoots() {
        const isDiffusion = this._getEffectiveIsDiffusionModel();

        let rootsData;
        if (isDiffusion && this.apiClient.modelType === 'checkpoints') {
            rootsData = await this.apiClient.fetchModelRoots('diffusion_model');
        } else if (this.apiClient.modelType === 'other' && this._otherSubType) {
            rootsData = await this.apiClient.fetchModelRoots(this._otherSubType);
        } else {
            // An undecidable other sub_type (null) intentionally lands
            // here: fetchModelRoots() lists all other roots so the user
            // can pick manually.
            rootsData = await this.apiClient.fetchModelRoots();
        }
        const modelRoot = document.getElementById('modelRoot');
        modelRoot.innerHTML = rootsData.roots.map(root =>
            `<option value="${root}">${root}</option>`
        ).join('');

        let defaultRoot;
        let subtypeDisplay;
        if (this.apiClient.modelType === 'other') {
            const otherDefaultRoots = state.global.settings.default_other_roots || {};
            defaultRoot = this._otherSubType ? (otherDefaultRoots[this._otherSubType] || '') : '';
            subtypeDisplay = this._otherSubType
                ? (MODEL_SUBTYPE_DISPLAY_NAMES[this._otherSubType] || this._otherSubType)
                : this.apiClient.apiConfig.config.displayName;
        } else {
            const singularType = isDiffusion
                ? 'unet'
                : this.apiClient.modelType.replace(/s$/, '');
            const defaultRootKey = `default_${singularType}_root`;
            defaultRoot = state.global.settings[defaultRootKey];
            subtypeDisplay = isDiffusion ? 'Diffusion Model' : this.apiClient.apiConfig.config.displayName;
        }
        console.log('Default root:', defaultRoot);
        console.log('Available roots:', rootsData.roots);
        // A download_root_rules hit preselects the rule's root so the
        // location-step preview matches where the download will land.
        const preferredRoot = findRootOption(rootsData.roots, this._resolvedRoot) ?? defaultRoot;
        modelRoot.value = resolveRootSelection(rootsData.roots, preferredRoot);

        document.getElementById('modelRootLabel').textContent =
            translate('modals.download.selectTypeRoot', { type: subtypeDisplay });

        this._renderRuleMatchHint();
    }

    /**
     * Show which download_root_rules rule routed this download to the
     * preselected root (or hide the hint when none matched). The user can
     * still override the root manually; the hint only explains the
     * preselection.
     */
    _renderRuleMatchHint() {
        const hint = document.getElementById('downloadRuleMatchHint');
        if (!hint) return;

        const rule = this._matchedRule;
        if (!rule || (rule.match_type !== 'base_model' && rule.match_type !== 'tag')) {
            hint.hidden = true;
            hint.textContent = '';
            return;
        }

        const match = Array.isArray(rule.match) ? rule.match : [];
        let value;
        let i18nKey;
        let fallback;
        if (rule.match_type === 'tag') {
            const modelTags = (this.currentVersion?.modelTags || [])
                .map((tag) => String(tag).trim().toLowerCase());
            value = match.find((entry) => modelTags.includes(String(entry).trim().toLowerCase()))
                || match[0]
                || '';
            i18nKey = 'modals.download.routedByRule.tag';
            fallback = `Routed by rule: tag "${value}"`;
        } else {
            value = this.currentVersion?.baseModel || match[0] || '';
            i18nKey = 'modals.download.routedByRule.baseModel';
            fallback = `Routed by rule: base model "${value}"`;
        }

        hint.textContent = translate(i18nKey, { value }, fallback);
        hint.hidden = false;
    }

    /**
     * Show the checkpoint/diffusion override toggle on the checkpoints page
     * (hidden elsewhere) and reflect the effective routing on its options.
     */
    _syncRoutingOverrideToggle() {
        const group = document.getElementById('routingOverrideGroup');
        if (!group) return;
        const isCheckpoints = this.apiClient.modelType === 'checkpoints';
        group.style.display = isCheckpoints ? '' : 'none';
        if (!isCheckpoints) return;

        const effective = this._getEffectiveIsDiffusionModel();
        group.querySelectorAll('.routing-override-option').forEach(btn => {
            const active = (btn.dataset.routing === 'diffusion') === effective;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
    }

    /**
     * Handle the user switching the checkpoint/diffusion routing toggle.
     * The override must never be silently ignored: the backend re-derives
     * the routing group only under "use default path", so overriding turns
     * that off for this session (the localStorage preference is left
     * untouched) to guarantee the picked root is the actual destination.
     */
    async handleRoutingOverrideChange(isDiffusion) {
        if (this.apiClient.modelType !== 'checkpoints') return;

        const overridden = isDiffusion !== this._isDiffusionModel;
        this._routingOverride = overridden ? isDiffusion : null;

        if (overridden && this.useDefaultPath) {
            this.useDefaultPath = false;
            const toggleInput = document.getElementById('useDefaultPath');
            if (toggleInput) {
                toggleInput.checked = false;
            }
        }

        this._syncRoutingOverrideToggle();

        try {
            await this._populateModelRoots();
            await this.initializeFolderTree();
            this.updatePathSelectionUI();
        } catch (error) {
            showToast('toast.downloads.loadError', { message: error.message }, 'error');
        }
    }

    /**
     * Decide whether this download routes to the diffusion model (unet)
     * roots rather than the checkpoint roots. The backend owns the routing
     * rule (file type first, baseModel fallback), so the location step asks
     * it; if the endpoint is unavailable we degrade to the local file-type
     * signal, which matches the backend for well-annotated models.
     */
    async _resolveIsDiffusionModel() {
        const localFileTypeCheck = this.selectedFile
            ? (this.selectedFile.type === 'UNet' || this.selectedFile.type === 'Diffusion Model')
            : (this.currentVersion?.files || []).some(
                f => f.type === 'UNet' || f.type === 'Diffusion Model'
            );

        // Only checkpoint downloads can route to the diffusion model roots;
        // without version metadata (e.g. Hugging Face downloads) the local
        // signal is all we have.
        if (this.apiClient.modelType !== 'checkpoints'
            || (!this.selectedFile && !this.currentVersion)) {
            return localFileTypeCheck;
        }

        try {
            const fileTypes = this.selectedFile
                ? [this.selectedFile.type]
                : (this.currentVersion?.files || []).map(f => f.type);
            const response = await fetch(DOWNLOAD_ENDPOINTS.routing, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model_type: 'checkpoint',
                    base_model: this.currentVersion?.baseModel || '',
                    file_types: fileTypes,
                    tags: this.currentVersion?.modelTags || [],
                }),
            });
            if (!response.ok) {
                throw new Error(`routing endpoint returned ${response.status}`);
            }
            const data = await response.json();
            if (typeof data.resolved_root === 'string' && data.resolved_root) {
                // Root a download_root_rules rule would send this download to.
                this._resolvedRoot = data.resolved_root;
            }
            this._matchedRule = data.matched_rule || null;
            if (typeof data.is_diffusion_model === 'boolean') {
                return data.is_diffusion_model;
            }
        } catch (error) {
            console.warn('[download] routing endpoint unavailable, '
                + 'falling back to local file-type check:', error);
        }
        return localFileTypeCheck;
    }

    /**
     * Resolve the root a download_root_rules rule routes this download to,
     * so the location step preselects the same root the backend will use.
     * Returns null when no rule matches or the endpoint is unavailable.
     */
    async _resolveRuleRoot() {
        // The checkpoints page already fetched the routing decision
        // (including the rule-resolved root) in _resolveIsDiffusionModel.
        if (this.apiClient.modelType === 'checkpoints') {
            return this._resolvedRoot ?? null;
        }

        // Other-page downloads route by sub_type, not by base model rules;
        // without version metadata (e.g. Hugging Face downloads) there is
        // no base model to match a rule against.
        if (this.apiClient.modelType === 'other'
            || (!this.selectedFile && !this.currentVersion)) {
            return null;
        }

        try {
            const fileTypes = this.selectedFile
                ? [this.selectedFile.type]
                : (this.currentVersion?.files || []).map(f => f.type);
            const response = await fetch(DOWNLOAD_ENDPOINTS.routing, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model_type: this.apiClient.modelType.replace(/s$/, ''),
                    base_model: this.currentVersion?.baseModel || '',
                    file_types: fileTypes,
                    tags: this.currentVersion?.modelTags || [],
                }),
            });
            if (!response.ok) {
                throw new Error(`routing endpoint returned ${response.status}`);
            }
            const data = await response.json();
            this._matchedRule = data.matched_rule || null;
            return (typeof data.resolved_root === 'string' && data.resolved_root) || null;
        } catch (error) {
            console.warn('[download] root rule resolution unavailable:', error);
            return null;
        }
    }

    /**
     * Resolve which other-page sub_type (vae/upscaler/text_encoder/
     * clip_vision/controlnet) this download routes to. The backend owns the
     * routing rule (explicit file pick first, model.type next, file.type
     * fallback), so the location step sends both the picked file's type
     * (selected_file_type) and the version's full file-type list and lets
     * the backend apply its priority chain. Returns null when the sub_type
     * cannot be decided; the location step then lists all other roots for
     * manual selection instead of guessing a folder.
     */
    async _resolveOtherSubType() {
        // Only other-page downloads route by sub_type; without version
        // metadata (e.g. Hugging Face downloads) there is nothing to route on.
        if (this.apiClient.modelType !== 'other'
            || (!this.selectedFile && !this.currentVersion)) {
            return null;
        }

        try {
            const fileTypes = (this.currentVersion?.files || []).map(f => f.type);
            const response = await fetch(DOWNLOAD_ENDPOINTS.routing, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model_type: 'other',
                    base_model: this.currentVersion?.baseModel || '',
                    file_types: fileTypes,
                    ...(this.selectedFile
                        ? { selected_file_type: this.selectedFile.type }
                        : {}),
                }),
            });
            if (!response.ok) {
                throw new Error(`routing endpoint returned ${response.status}`);
            }
            const data = await response.json();
            if (data.disabled) {
                // The matching sub_type (or the whole Other Models feature) is
                // switched off: auto-routing is refused, so offer the settings
                // shortcut while the user's intent is clear.
                showActionToast('other.disabled.downloadBlocked', {}, 'warning', {
                    actionText: translate('other.disabled.enableAction', {}, 'Enable Other Models'),
                    onAction: () => openOtherModelsSettings(),
                });
                return null;
            }
            return data.sub_type || null;
        } catch (error) {
            console.warn('[download] other routing endpoint unavailable, '
                + 'falling back to manual root selection:', error);
            return null;
        }
    }

    loadDefaultPathSetting() {
        const modelType = this.apiClient.modelType;
        const storageKey = `use_default_path_${modelType}`;
        this.useDefaultPath = getStorageItem(storageKey, false);

        const toggleInput = document.getElementById('useDefaultPath');
        if (toggleInput) {
            toggleInput.checked = this.useDefaultPath;
            this.updatePathSelectionUI();
        }
    }

    toggleDefaultPath(event) {
        this.useDefaultPath = event.target.checked;

        // Save to localStorage per model type
        const modelType = this.apiClient.modelType;
        const storageKey = `use_default_path_${modelType}`;
        setStorageItem(storageKey, this.useDefaultPath);

        this.updatePathSelectionUI();
        this.updateTargetPath();
    }

    /**
     * Synthesize a clickable URL for a single-download failure entry.
     * Single downloads have no pasted URL, so the modal link is derived from
     * the model/version ids (CivitAI) or the external repo/file.
     */
    _buildSingleItemUrl({ modelId, versionId, source, repo = null, filename = null }) {
        if (isExternalModelSource(source) && repo) {
            return buildModelSourceFilePage({
                platform: source,
                repo,
                filename,
            }) || getModelSource(source).canonical(repo);
        }
        if (modelId) {
            return buildCivitaiUrl({
                modelId,
                versionId,
                host: normalizeCivitaiPageHost(state?.global?.settings?.civitai_host),
            });
        }
        return null;
    }

    async executeDownloadWithProgress({
        modelId,
        versionId,
        versionName = '',
        modelRoot = '',
        targetFolder = '',
        useDefaultPaths = false,
        useSaveDirAsRoot = false,
        source = null,
        fileParams = null,
        closeModal = false,
        deferReload = false,
        suppressSuccessToast = false,
        suppressFailureSummary = false,
        isLatestVersion = null,
        wasLocallyOwned = null,
    }) {
        const config = this.apiClient?.apiConfig?.config;

        if (!this.apiClient || !config) {
            throw new Error('Download manager is not initialized with an API client');
        }

        const displayName = versionName || `#${versionId}`;
        const retryParams = { modelId, versionId, versionName, modelRoot, targetFolder, useDefaultPaths, useSaveDirAsRoot, source, fileParams, closeModal: false, deferReload, suppressSuccessToast, suppressFailureSummary, isLatestVersion, wasLocallyOwned };
        this._lastDownloadError = null;
        let ws = null;
        let updateProgress = () => { };
        let cancelled = false;
        const downloadId = Date.now().toString();

        try {
            this.loadingManager.restoreProgressBar();
            updateProgress = this.loadingManager.showDownloadProgress(1);
            updateProgress(0, 0, displayName);
            const wsProtocol = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
            ws = new WebSocket(`${wsProtocol}${window.location.host}/ws/download-progress?id=${downloadId}`);

            this.loadingManager.showCancelButton(async () => {
                if (cancelled) return;
                cancelled = true;
                try {
                    await this.apiClient.cancelDownload(downloadId);
                } catch (e) {
                    console.error('Cancel request failed:', e);
                }
            });

            ws.onmessage = event => {
                const data = JSON.parse(event.data);

                if (data.type === 'download_id') {
                    console.log(`Connected to download progress with ID: ${data.download_id}`);
                    return;
                }

                if (data.status === 'cancelled') {
                    cancelled = true;
                    this.loadingManager.setStatus(translate('modals.download.status.cancelled', {}, 'Download cancelled'));
                    return;
                }

                if (data.status === 'progress' && data.download_id === downloadId) {
                    const metrics = {
                        bytesDownloaded: data.bytes_downloaded,
                        totalBytes: data.total_bytes,
                        bytesPerSecond: data.bytes_per_second,
                    };

                    updateProgress(data.progress, 0, displayName, metrics);

                    if (data.progress < 3) {
                        this.loadingManager.setStatus(translate('modals.download.status.preparing'));
                    } else if (data.progress === 3) {
                        this.loadingManager.setStatus(translate('modals.download.status.downloadedPreview'));
                    } else if (data.progress > 3 && data.progress < 100) {
                        this.loadingManager.setStatus(
                            translate('modals.download.status.downloadingFile', { type: config.singularName })
                        );
                    } else {
                        this.loadingManager.setStatus(translate('modals.download.status.finalizing'));
                    }
                }
            };

            ws.onerror = error => {
                console.error('WebSocket error:', error);
            };

            const response = await this.apiClient.downloadModel(
                modelId,
                versionId,
                modelRoot,
                targetFolder,
                useDefaultPaths,
                downloadId,
                source,
                fileParams,
                useSaveDirAsRoot
            );

            if (cancelled) {
                return false;
            }

            if (response?.skipped) {
                this.loadingManager.setStatus(translate('modals.download.status.finalizing'));
                updateProgress(100, 0, displayName);
                if (!suppressSuccessToast) {
                    showToast('toast.loras.downloadSkippedByBaseModel', { baseModel: response.base_model || 'Unknown' }, 'warning');
                }
                if (closeModal) {
                    modalManager.closeModal('downloadModal');
                }
                return true;
            }

            if (!response?.success) {
                this.loadingManager.setStatus(translate('modals.download.status.finalizing'));
                const errorMessage = response?.error || 'Unknown error';
                // Always record the latest failure so callers can distinguish
                // an unresolvable model (not found / deleted) from a transient
                // transport failure; the summary flow below may or may not run.
                this._lastDownloadError = errorMessage;
                // When the caller aggregates failures itself (multi-file
                // loop), just record the error and return (#1058).
                if (suppressFailureSummary) {
                    return false;
                }
                // A file-level "already in library" rejection is an expected
                // outcome when browsing files of a partially downloaded
                // version — surface it as a lightweight toast instead of the
                // failure summary modal so the user can simply go back and
                // pick another file (#1058).
                if (typeof errorMessage === 'string' && errorMessage.includes('already exists in')) {
                    showToast(errorMessage, {}, 'info');
                    return false;
                }
                showDownloadBatchSummary({
                    total: 1,
                    completed: 0,
                    failedItems: [{
                        item: {
                            modelId,
                            versionId,
                            source,
                            url: this._buildSingleItemUrl({ modelId, versionId, source }),
                        },
                        error: errorMessage,
                        name: displayName,
                    }],
                    onRetry: () => this.executeDownloadWithProgress(retryParams),
                });
                return false;
            }

            if (!suppressSuccessToast) {
                showToast('toast.loras.downloadCompleted', {}, 'success');
            }

            if (closeModal) {
                modalManager.closeModal('downloadModal');
            }

            if (ws && ws.readyState === WebSocket.OPEN) {
                ws.close();
                ws = null;
            }

            if (!deferReload) {
                // In-place view update instead of a full page reload: the
                // download only flips the update flag for one model, so we
                // reconcile its cards without resetting the listing, the
                // scroll position or the sidebar's active folder (#1078).
                // The legacy code hijacked `pageState.activeFolder` here
                // whenever a custom target folder was used.
                await this._reconcileViewAfterDownload({
                    modelId,
                    isLatestVersion: isLatestVersion ?? this._isDownloadingLatestVersion(versionId),
                    wasLocallyOwned,
                });
            }

            return true;
        } catch (error) {
            if (cancelled) {
                console.log('Download cancelled by user:', downloadId);
            } else {
                console.error('Failed to download model version:', error);
                if (suppressFailureSummary) {
                    this._lastDownloadError = error?.message || 'Unknown error';
                    return false;
                }
                showDownloadBatchSummary({
                    total: 1,
                    completed: 0,
                    failedItems: [{
                        item: {
                            modelId,
                            versionId,
                            source,
                            url: this._buildSingleItemUrl({ modelId, versionId, source }),
                        },
                        error: error?.message || 'Unknown error',
                        name: displayName,
                    }],
                    onRetry: () => this.executeDownloadWithProgress(retryParams),
                });
            }
            return false;
        } finally {
            try {
                if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
                    ws.close();
                }
            } catch (closeError) {
                console.debug('Failed to close download progress socket:', closeError);
            }
            this.loadingManager.hide();
        }
    }

    /**
     * Reconcile the current model listing after a successful download,
     * without resetting the whole page (#1078).
     *
     * The legacy behaviour re-loaded page 1 and scrolled to the top after
     * every download, and hijacked the sidebar's active folder whenever a
     * custom target folder was used. In-place reconciliation only touches
     * the cards that can change as a result of the download:
     *
     * - Updates view: once the newest eligible version is installed the
     *   model no longer qualifies, so its cards are removed from the list
     *   (the update flag is model-level, so every visible card of the
     *   model disappears at once).
     * - Normal listing: the card stays; only the update flag is cleared.
     * - An owned model outside the current view (different folder / filter /
     *   window): nothing changes.
     * - A brand-new model has no card to reconcile in place, so the listing
     *   falls back to the legacy reload to make the new card visible.
     *
     * The sidebar folder tree is refreshed separately so folder counts
     * stay accurate without touching the model listing or scroll position.
     *
     * @param {object} opts
     * @param {string|number} opts.modelId CivitAI model id of the downloaded model.
     * @param {boolean} [opts.isLatestVersion=true] True when the downloaded
     *   version is the newest known remote version, so the update flag can
     *   be cleared. When false (user deliberately picked an older version)
     *   the list is left untouched.
     * @param {boolean} [opts.refreshSidebar=true] Whether to refresh the
     *   sidebar folder tree afterwards (batch callers batch this into a
     *   single refresh).
     * @param {boolean|null} [opts.wasLocallyOwned=null] Whether any version
     *   of the model was already in the library before this download. Only
     *   an explicit true keeps the no-op for a model outside the current
     *   view; false (brand-new) and null (unknown) reload the listing so a
     *   new card can appear.
     * @returns {Promise<boolean>} True when an in-place update was applied.
     */
    async _reconcileViewAfterDownload({ modelId, isLatestVersion = true, refreshSidebar = true, wasLocallyOwned = null } = {}) {
        const scroller = state?.virtualScroller;
        const items = Array.isArray(scroller?.items) ? scroller.items : [];

        // No virtual scroller (page without one, not on a listing page,
        // recipes duplicates mode, ...) — fall back to the legacy reload.
        if (!scroller || items.length === 0 || typeof scroller.removeMultipleItemsByFilePath !== 'function') {
            await resetAndReload(true);
            return false;
        }

        if (modelId == null) {
            // No CivitAI identity (e.g. HF downloads) — nothing to reconcile.
            await this._refreshSidebarAfterReconcile(refreshSidebar);
            return false;
        }

        const key = String(modelId);
        const matches = items.filter(item => {
            const civitai = item?.civitai;
            return civitai != null && String(civitai.modelId) === key;
        });

        if (matches.length === 0) {
            // No card of this model is visible. A brand-new model (or one
            // whose ownership is unknown) has no card anywhere in the
            // listing to reconcile in place — fall back to the legacy
            // reload so the new card becomes visible. An owned model that
            // merely sits outside the current view keeps the no-op (#1078).
            if (wasLocallyOwned !== true) {
                await resetAndReload(true);
                return true;
            }
            await this._refreshSidebarAfterReconcile(refreshSidebar);
            return false;
        }

        const pageState = this.apiClient?.getPageState ? this.apiClient.getPageState() : null;
        const updatesView = pageState?.showUpdateAvailableOnly === true;

        if (updatesView && isLatestVersion) {
            const paths = matches.map(match => match.file_path).filter(Boolean);
            if (paths.length > 0) {
                scroller.removeMultipleItemsByFilePath(paths);
            }
        } else if (!updatesView && isLatestVersion) {
            for (const match of matches) {
                if (match.file_path) {
                    scroller.updateSingleItem(match.file_path, { update_available: false });
                }
            }
        }
        // isLatestVersion === false: deliberately downloading an older
        // version keeps the update flag — nothing changes in the list.

        await this._refreshSidebarAfterReconcile(refreshSidebar);
        return true;
    }

    /**
     * Reconcile the listing after a batch download. CivitAI models are
     * matched card-by-card via `_reconcileViewAfterDownload`; HF
     * downloads (no CivitAI identity to match) keep the legacy reload.
     */
    async _reconcileBatchViewAfterDownload(completedCivitaiItems = [], externalCompletedCount = 0) {
        if (externalCompletedCount > 0) {
            await resetAndReload(true);
            return;
        }
        const scroller = state?.virtualScroller;
        if (!scroller || !Array.isArray(scroller.items)) {
            await resetAndReload(true);
            return;
        }
        const seen = new Set();
        for (const item of completedCivitaiItems) {
            const modelId = item?.modelId;
            if (modelId == null || seen.has(String(modelId))) {
                continue;
            }
            seen.add(String(modelId));
            await this._reconcileViewAfterDownload({
                modelId,
                isLatestVersion: this._isVersionLatest(item.selectedVersion?.id, item.versions),
                refreshSidebar: false,
                wasLocallyOwned: this._computeWasLocallyOwned(item.versions),
            });
        }
        await this._refreshSidebarAfterReconcile(true);
    }

    /**
     * Refresh the sidebar folder tree (counts only — never the model
     * listing). Lazy import keeps SidebarManager out of DownloadManager's
     * load graph (it transitively imports BulkManager and friends).
     */
    async _refreshSidebarAfterReconcile(shouldRefresh) {
        if (shouldRefresh === false) {
            return;
        }
        try {
            const { sidebarManager } = await import('../components/SidebarManager.js');
            if (sidebarManager && typeof sidebarManager.refresh === 'function') {
                await sidebarManager.refresh();
            }
        } catch (error) {
            console.debug('Failed to refresh sidebar after download:', error);
        }
    }

    /**
     * True when `versionId` is the newest known remote version of the
     * versions list. Unknown/missing lists are treated as "latest" so the
     * common download-the-update flow reconciles by default; callers that
     * know the remote version set pass an explicit flag instead.
     */
    _isVersionLatest(versionId, versions) {
        if (!Array.isArray(versions) || versions.length === 0) {
            return true;
        }
        let maxId = null;
        for (const version of versions) {
            const id = Number(version?.id ?? version?.versionId);
            if (!Number.isFinite(id)) {
                continue;
            }
            if (maxId === null || id > maxId) {
                maxId = id;
            }
        }
        if (maxId === null) {
            return true;
        }
        const target = Number(versionId);
        if (!Number.isFinite(target)) {
            return true;
        }
        return target >= maxId;
    }

    /** True when the currently selected version is the newest remote one. */
    _isDownloadingLatestVersion(versionId) {
        return this._isVersionLatest(versionId, this.versions);
    }

    /**
     * Whether any version of the model was already in the library before
     * the download, derived from the `existsLocally` flags of the version
     * list the modal fetched up front. Returns null when no version list is
     * available (callers outside the modal flow).
     */
    _computeWasLocallyOwned(versions) {
        if (!Array.isArray(versions) || versions.length === 0) {
            return null;
        }
        return versions.some(version => version && version.existsLocally === true);
    }

    /**
     * Download multiple selected files of the same version sequentially,
     * reusing the location-step choices for every file. Per-file toasts,
     * reloads and failure modals are suppressed; a single aggregated result
     * is shown at the end (design decision D5, #1058).
     */
    async _downloadSelectedFilesSequentially({ modelRoot, targetFolder, useDefaultPaths, useSaveDirAsRoot = false, files = null }) {
        const filesToDownload = files || this.selectedFiles;
        const totalFiles = filesToDownload.length;
        const failedItems = [];
        let completedDownloads = 0;

        for (const file of filesToDownload) {
            const fileParams = {
                id: file.id,
                name: file.name || null,
                type: file.type || 'Model',
                format: file.metadata?.format || null,
                size: file.metadata?.size || null,
                fp: file.metadata?.fp || null,
            };

            console.log('[download] multi-file loop: downloading file id=%s, name="%s" (%d/%d)',
                fileParams.id, fileParams.name, completedDownloads + failedItems.length + 1, totalFiles);

            const success = await this.executeDownloadWithProgress({
                modelId: this.modelId,
                versionId: this.currentVersion.id,
                versionName: file.name || `${this.currentVersion.name} #${file.id}`,
                modelRoot,
                targetFolder,
                useDefaultPaths,
                useSaveDirAsRoot,
                source: this.source,
                fileParams,
                closeModal: false,
                deferReload: true,
                suppressSuccessToast: true,
                suppressFailureSummary: true,
            });

            if (success) {
                completedDownloads++;
            } else {
                failedItems.push({
                    item: {
                        modelId: this.modelId,
                        versionId: this.currentVersion.id,
                        source: this.source,
                        file,
                        url: this._buildSingleItemUrl({
                            modelId: this.modelId,
                            versionId: this.currentVersion.id,
                            source: this.source,
                        }),
                    },
                    error: this._lastDownloadError || 'Unknown error',
                    name: file.name || `#${file.id}`,
                });
            }
        }

        if (failedItems.length === 0) {
            showToast('toast.loras.allDownloadSuccessful', { count: completedDownloads }, 'success');
        } else {
            showDownloadBatchSummary({
                total: totalFiles,
                completed: completedDownloads,
                failedItems,
                onRetry: () => this._downloadSelectedFilesSequentially({
                    modelRoot,
                    targetFolder,
                    useDefaultPaths,
                    useSaveDirAsRoot,
                    files: failedItems.map(f => f.item.file),
                }),
            });
        }

        // Full success: reconcile the model's cards in place. On partial
        // failure keep the listing untouched so the still-outdated version
        // flags survive until the user retries the remaining files.
        if (failedItems.length === 0) {
            await this._reconcileViewAfterDownload({
                modelId: this.modelId,
                isLatestVersion: this._isDownloadingLatestVersion(this.currentVersion?.id),
                wasLocallyOwned: this._computeWasLocallyOwned(this.versions),
            });
        }
        return failedItems.length === 0;
    }

    async _downloadExternalRepoFiles({ modelRoot, targetFolder, useDefaultPaths, files = null }) {
        modalManager.closeModal('downloadModal');
        this.loadingManager.restoreProgressBar();
        const platform = this.sourcePlatform;
        const filesToDownload = files || this.sourceSelectedFiles;
        const totalFiles = filesToDownload.length;
        const updateProgress = this.loadingManager.showDownloadProgress(totalFiles);

        let cancelled = false;
        let currentDownloadId = null;
        const failedFiles = [];

        this.loadingManager.showCancelButton(async () => {
            if (cancelled) return;
            cancelled = true;
            if (currentDownloadId) {
                try {
                    await this.apiClient.cancelDownload(currentDownloadId);
                } catch (e) {
                    console.error('Cancel request failed:', e);
                }
            }
        });

        try {
            let completedDownloads = 0;
            for (let i = 0; i < totalFiles; i++) {
                if (cancelled) break;

                const filename = filesToDownload[i];
                updateProgress(0, completedDownloads, filename);
                this.loadingManager.setStatus(`Downloading ${filename}...`);

                currentDownloadId = Date.now().toString() + '_' + i;
                const wsProtocol = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
                const ws = new WebSocket(`${wsProtocol}${window.location.host}/ws/download-progress?id=${currentDownloadId}`);

                try {
                    await new Promise((resolve, reject) => {
                        ws.onopen = resolve;
                        ws.onerror = reject;
                    });

                    const snapshotCompleted = completedDownloads;
                    ws.onmessage = (event) => {
                        const data = JSON.parse(event.data);
                        if (data.status === 'cancelled') {
                            cancelled = true;
                            return;
                        }
                        // Indexing / site metadata: the transfer is over but the
                        // backend is still working, so say so instead of
                        // leaving the bar frozen at 100%.
                        if (this._applyMetadataStage(data, updateProgress, snapshotCompleted, filename)) {
                            return;
                        }
                        if (data.status === 'progress') {
                            const metrics = {
                                bytesDownloaded: data.bytes_downloaded,
                                totalBytes: data.total_bytes,
                                bytesPerSecond: data.bytes_per_second,
                            };
                            updateProgress(data.progress, snapshotCompleted, filename, metrics);
                        }
                    };

                    const response = await this.apiClient.downloadModelSource({
                        platform,
                        repo: this.sourceRepoId,
                        filename,
                        revision: this._defaultRevisionFor(platform),
                        modelRoot,
                        relativePath: targetFolder,
                        useDefaultPaths,
                        download_id: currentDownloadId,
                    });

                    if (cancelled) break;

                    if (response?.success) {
                        completedDownloads++;
                        updateProgress(100, completedDownloads, filename);
                    } else {
                        failedFiles.push({
                            item: {
                                source: platform,
                                repo: this.sourceRepoId,
                                filename,
                                url: this._buildSingleItemUrl({ source: platform, repo: this.sourceRepoId, filename }),
                            },
                            error: response?.error || 'Unknown error',
                            name: filename,
                        });
                    }
                } catch (err) {
                    if (!cancelled) {
                        console.error(`Failed to download repo file ${filename}:`, err);
                        failedFiles.push({
                            item: {
                                source: platform,
                                repo: this.sourceRepoId,
                                filename,
                                url: this._buildSingleItemUrl({ source: platform, repo: this.sourceRepoId, filename }),
                            },
                            error: err?.message || 'Unknown error',
                            name: filename,
                        });
                    }
                } finally {
                    ws.close();
                }
            }

            if (cancelled) {
                showToast('toast.downloads.downloadStopped', {}, 'info',
                    `Download cancelled. ${completedDownloads} item(s) completed.`);
                await resetAndReload(true);
                return true;
            }
            if (failedFiles.length === 0) {
                showToast('toast.loras.downloadCompleted', {}, 'success');
                await resetAndReload(true);
                return true;
            }
            showDownloadBatchSummary({
                total: totalFiles,
                completed: completedDownloads,
                failedItems: failedFiles,
                onRetry: () => this._downloadExternalRepoFiles({
                    modelRoot,
                    targetFolder,
                    useDefaultPaths,
                    files: failedFiles.map((f) => f.item.filename),
                }),
            });
            await resetAndReload(true);
            return false;
        } catch (error) {
            if (!cancelled) {
                console.error('Failed to download HF model:', error);
                showToast('toast.downloads.downloadError', { message: error?.message }, 'error');
            }
            return false;
        } finally {
            this.loadingManager.hide();
        }
    }

    updatePathSelectionUI() {
        const manualSelection = document.getElementById('manualPathSelection');

        // Always show manual path selection, but disable/enable based on useDefaultPath
        manualSelection.style.display = 'block';
        if (this.useDefaultPath) {
            manualSelection.classList.add('disabled');
            // Disable all inputs and buttons inside manualSelection
            manualSelection.querySelectorAll('input, select, button').forEach(el => {
                el.disabled = true;
                el.tabIndex = -1;
            });
        } else {
            manualSelection.classList.remove('disabled');
            manualSelection.querySelectorAll('input, select, button').forEach(el => {
                el.disabled = false;
                el.tabIndex = 0;
            });
        }

        // Always update the main path display
        this.updateTargetPath();
    }

    showBatchPreviewStep() {
        document.querySelectorAll('.download-step').forEach(step => step.style.display = 'none');
        document.getElementById('batchPreviewStep').style.display = 'flex';

        const validCount = this.batchModels.filter(m => {
            if (m.error) return false;
            if (isExternalModelSource(m.source)) return m.checked !== false;
            return m.selectedVersion;
        }).length;
        document.getElementById('downloadModalTitle').textContent =
            translate('modals.download.titleWithType', { type: this.apiClient.apiConfig.config.displayName }) +
            ` (${validCount})`;

        const list = document.getElementById('batchPreviewList');
        const hasExternalItems = this.batchModels.some(
            m => isExternalModelSource(m.source) && !m.error
        );

        // Error items render flat, outside any group
        const errorItemsHtml = this.batchModels.map((item, index) => {
            if (!item.error) return null;
            return `
                <div class="batch-preview-item batch-preview-error" data-index="${index}">
                    <div class="batch-preview-icon">
                        <i class="fas fa-exclamation-triangle"></i>
                    </div>
                    <div class="batch-preview-info">
                        <div class="batch-preview-name">${item.url}</div>
                        <div class="batch-preview-meta batch-preview-error-text">${item.error}</div>
                    </div>
                    <button class="batch-preview-remove" data-index="${index}" title="${translate('common.actions.remove', {}, 'Remove')}">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
            `;
        }).filter(Boolean).join('');

        // CivitAI items render flat, outside any group (unchanged)
        const civitaiItemsHtml = this.batchModels.map((item, index) => {
            if (item.error) return null;
            if (isExternalModelSource(item.source)) return null;
            const ver = item.selectedVersion;
            const firstImage = ver?.images?.find(img => !img.url.endsWith('.mp4'));
            const thumbnailUrl = firstImage ? firstImage.url : '/loras_static/images/no-preview.png';
            const fileSize = ver?.modelSizeKB
                ? (ver.modelSizeKB / 1024).toFixed(1)
                : (ver?.files?.[0]?.sizeKB ? (ver.files[0].sizeKB / 1024).toFixed(1) : '?');
            const existsLocally = ver?.existsLocally;
            // Multi-file versions that are only partially downloaded get a
            // distinct hint instead of the plain in-library badge (#1058).
            const isPartiallyDownloaded = existsLocally
                && this._getWeightFiles(ver).length > 1
                && this._getRemainingFiles(ver).length > 0;
            const localBadgeLabel = isPartiallyDownloaded
                ? translate('modals.download.partiallyDownloaded', {}, 'Partially downloaded')
                : translate('modals.download.inLibrary');
            return `
                <div class="batch-preview-item ${existsLocally ? 'batch-preview-local' : ''}" data-index="${index}">
                    <div class="batch-preview-thumbnail">
                        <img src="${thumbnailUrl}" alt="">
                    </div>
                    <div class="batch-preview-info">
                        <div class="batch-preview-name">${ver?.name || `Model #${item.modelId}`}</div>
                        <div class="batch-preview-meta">
                            ${ver?.baseModel ? `<span>${ver.baseModel}</span>` : ''}
                            <span>${fileSize} MB</span>
                            ${existsLocally ? `<span class="batch-preview-local-badge"><i class="fas fa-check"></i> ${localBadgeLabel}</span>` : ''}
                        </div>
                    </div>
                    ${item.versions.length > 1 ? `
                        <button class="batch-preview-change-version secondary-btn" data-index="${index}">
                            ${translate('common.actions.change', {}, 'Change')}
                        </button>
                    ` : ''}
                </div>
            `;
        }).filter(Boolean).join('');

        // Group external-repository items by platform + repo so that the same
        // `owner/name` on two sites stays in two groups (data model stays flat
        // — only rendering groups).
        const externalGroups = {};
        this.batchModels.forEach((item, index) => {
            if (item.error || !isExternalModelSource(item.source)) return;
            const groupKey = this._externalGroupKey(item);
            if (!externalGroups[groupKey]) {
                externalGroups[groupKey] = { repo: item.repo || 'unknown', items: [] };
            }
            externalGroups[groupKey].items.push({ item, index });
        });

        const renderExternalItem = ({ item, index }) => {
            const fileSize = item.fileSizeBytes ? formatFileSize(item.fileSizeBytes) : '?';
            const badge = getModelSource(item.source)?.label || item.source;
            return `
                <div class="batch-preview-item" data-index="${index}">
                    <input type="checkbox" class="batch-preview-checkbox"
                           data-index="${index}" ${item.checked !== false ? 'checked' : ''} />
                    <div class="batch-preview-info">
                        <div class="batch-preview-name">${item.displayName || item.filename || `${badge} #${index}`} <span class="hf-badge">${badge}</span></div>
                        <div class="batch-preview-meta">
                            <span>${fileSize}</span>
                            <span>${item.repo || ''}</span>
                        </div>
                    </div>
                    <button class="batch-preview-remove" data-index="${index}" title="${translate('common.actions.remove', {}, 'Remove')}">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
            `;
        };

        const externalGroupsHtml = Object.keys(externalGroups).map(groupKey => {
            const { repo, items } = externalGroups[groupKey];
            const isCollapsed = this.sourceRepoCollapsed[groupKey] === true;
            const allChecked = items.every(({ item }) => item.checked !== false);
            const fileCount = items.length;
            return `
                <div class="batch-preview-group" data-repo="${groupKey}">
                    <div class="batch-preview-group-header">
                        <i class="fas fa-chevron-right batch-preview-group-toggle ${isCollapsed ? '' : 'expanded'}"></i>
                        <span class="batch-preview-group-name">${repo}</span>
                        <span class="batch-preview-group-count">${fileCount} ${translate('modals.download.fileSelection.files', {}, 'files')}</span>
                        <input type="checkbox" class="batch-preview-group-select-all" data-repo="${groupKey}" ${allChecked ? 'checked' : ''} />
                    </div>
                    <div class="batch-preview-group-body ${isCollapsed ? '' : 'expanded'}">
                        ${items.map(renderExternalItem).join('')}
                    </div>
                </div>
            `;
        }).join('');

        let itemsHtml = errorItemsHtml + civitaiItemsHtml + externalGroupsHtml;

        // Prepend select-all toolbar if there are external items with checkboxes
        if (hasExternalItems) {
            const allChecked = this.batchModels
                .filter(m => isExternalModelSource(m.source) && !m.error)
                .every(m => m.checked !== false);
            itemsHtml = `
                <div class="batch-preview-select-all">
                    <input type="checkbox" id="batchSelectAll" ${allChecked ? 'checked' : ''} />
                    <label for="batchSelectAll">${translate('modals.download.selectAll', {}, 'Select All')}</label>
                </div>
            ` + itemsHtml;
        }

        list.innerHTML = itemsHtml;

        const updateCountAndSelectAll = () => {
            const checkedCount = this.batchModels.filter(
                m => !m.error && m.checked !== false
            ).length;
            document.getElementById('downloadModalTitle').textContent =
                translate('modals.download.titleWithType', { type: this.apiClient.apiConfig.config.displayName }) +
                ` (${checkedCount})`;
            const nextBtn = document.getElementById('nextFromBatchBtn');
            nextBtn.disabled = checkedCount === 0;
            nextBtn.classList.toggle('disabled', checkedCount === 0);
            // Global select-all
            const selectAll = document.getElementById('batchSelectAll');
            if (selectAll) {
                const externalItems = this.batchModels.filter(
                    m => isExternalModelSource(m.source) && !m.error
                );
                selectAll.checked = externalItems.length > 0
                    && externalItems.every(m => m.checked !== false);
            }
            // Per-group select-all
            list.querySelectorAll('.batch-preview-group-select-all').forEach(gsa => {
                const repo = gsa.dataset.repo;
                const repoItems = this.batchModels.filter(
                    m => isExternalModelSource(m.source) && !m.error && this._externalGroupKey(m) === repo
                );
                gsa.checked = repoItems.length > 0 && repoItems.every(m => m.checked !== false);
            });
        };

        list.onclick = (e) => {
            // Per-group select-all checkbox
            const groupSelectAll = e.target.closest('.batch-preview-group-select-all');
            if (groupSelectAll) {
                const repo = groupSelectAll.dataset.repo;
                const checked = groupSelectAll.checked;
                this.batchModels.forEach((m, idx) => {
                    if (isExternalModelSource(m.source) && !m.error && this._externalGroupKey(m) === repo) {
                        m.checked = checked;
                        const cb = list.querySelector(`.batch-preview-checkbox[data-index="${idx}"]`);
                        if (cb) cb.checked = checked;
                    }
                });
                updateCountAndSelectAll();
                return;
            }

            const header = e.target.closest('.batch-preview-group-header');
            if (header) {
                const group = header.closest('.batch-preview-group');
                const repo = group.dataset.repo;
                const body = group.querySelector('.batch-preview-group-body');
                const toggle = group.querySelector('.batch-preview-group-toggle');
                const isCollapsed = this.sourceRepoCollapsed[repo];
                if (isCollapsed) {
                    this.sourceRepoCollapsed[repo] = false;
                    body.style.transition = ''; // restore in case collapse was interrupted
                    body.classList.add('expanded');
                    toggle.classList.add('expanded');
                    // force reflow so expanded class is registered before setting height
                    void body.offsetHeight;
                    body.style.maxHeight = body.scrollHeight + 'px';
                    const onEnd = (e) => {
                        if (e.propertyName !== 'max-height') return;
                        if (this.sourceRepoCollapsed[repo] !== false) return;
                        body.style.maxHeight = ''; // fall back to .expanded's 9999px
                        body.removeEventListener('transitionend', onEnd);
                    };
                    body.addEventListener('transitionend', onEnd);
                } else {
                    this.sourceRepoCollapsed[repo] = true;
                    body.style.maxHeight = body.scrollHeight + 'px';
                    requestAnimationFrame(() => {
                        // animate only max-height; keep expanded so opacity stays 1
                        body.style.transition = 'max-height 0.35s ease';
                        body.style.maxHeight = '0';
                        toggle.classList.remove('expanded');
                        const onEnd = (e) => {
                            if (e.propertyName !== 'max-height') return;
                            if (this.sourceRepoCollapsed[repo] !== true) return; // state changed since
                            body.classList.remove('expanded');
                            body.style.transition = '';
                            body.removeEventListener('transitionend', onEnd);
                        };
                        body.addEventListener('transitionend', onEnd);
                    });
                }
                return;
            }

            const removeBtn = e.target.closest('.batch-preview-remove');
            if (removeBtn) {
                const idx = parseInt(removeBtn.dataset.index);
                this.batchModels.splice(idx, 1);
                this.showBatchPreviewStep();
                return;
            }
            const changeBtn = e.target.closest('.batch-preview-change-version');
            if (changeBtn) {
                const idx = parseInt(changeBtn.dataset.index);
                this.openBatchVersionEditor(idx);
            }
        };

        // Individual HF checkbox handler
        const checkboxes = list.querySelectorAll('.batch-preview-checkbox');
        checkboxes.forEach(cb => {
            cb.addEventListener('change', (e) => {
                const idx = parseInt(e.target.dataset.index);
                if (this.batchModels[idx]) {
                    this.batchModels[idx].checked = e.target.checked;
                }
                updateCountAndSelectAll();
            });
        });

        // Global select-all handler
        const selectAll = document.getElementById('batchSelectAll');
        if (selectAll) {
            selectAll.addEventListener('change', (e) => {
                const checked = e.target.checked;
                const hfCheckboxes = list.querySelectorAll('.batch-preview-checkbox');
                hfCheckboxes.forEach(cb => {
                    cb.checked = checked;
                    const idx = parseInt(cb.dataset.index);
                    if (this.batchModels[idx]) {
                        this.batchModels[idx].checked = checked;
                    }
                });
                updateCountAndSelectAll();
            });
        }

        const nextBtn = document.getElementById('nextFromBatchBtn');
        nextBtn.disabled = validCount === 0;
        nextBtn.classList.toggle('disabled', validCount === 0);
    }

    openBatchVersionEditor(index) {
        this.editingBatchIndex = index;
        const item = this.batchModels[index];

        this.versions = item.versions;
        this.currentVersion = item.selectedVersion;

        document.getElementById('batchPreviewStep').style.display = 'none';
        this.showVersionStep();
    }

    backToUrlFromBatch() {
        document.getElementById('batchPreviewStep').style.display = 'none';
        document.getElementById('urlStep').style.display = 'block';
    }

    nextFromBatch() {
        // For HF items, respect the checked flag; for CivitAI items, use selectedVersion
        const validModels = this.batchModels.filter(m => {
            if (m.error) return false;
            if (isExternalModelSource(m.source)) return m.checked !== false;
            return m.selectedVersion;
        });
        if (validModels.length === 0) return;
        this.proceedToLocation();
    }

    backToUrl() {
        document.getElementById('versionStep').style.display = 'none';
        if (this.isBatchMode && this.editingBatchIndex >= 0) {
            this.editingBatchIndex = -1;
            this.showBatchPreviewStep();
        } else {
            document.getElementById('urlStep').style.display = 'block';
        }
    }

    backToVersions() {
        document.getElementById('downloadLocationStep').style.display = 'none';
        if (this.isBatchMode) {
            document.getElementById('batchPreviewStep').style.display = 'block';
        } else {
            document.getElementById('versionStep').style.display = 'block';
        }
    }

    closeModal() {
        // Clean up folder tree manager
        if (this.folderTreeManager) {
            this.folderTreeManager.destroy();
        }
        modalManager.closeModal('downloadModal');
    }

    async startDownload() {
        const modelRoot = document.getElementById('modelRoot').value;
        const config = this.apiClient.apiConfig.config;

        if (!modelRoot) {
            showToast('toast.models.pleaseSelectRoot', { type: config.displayName }, 'error');
            return;
        }

        let targetFolder = '';
        let useDefaultPaths = false;

        if (this.useDefaultPath) {
            useDefaultPaths = true;
        } else {
            targetFolder = this.folderTreeManager.getSelectedPath();
        }
        if (!this.isBatchMode) {
            // Single-item download
            if (isExternalModelSource(this.source)) {
                return this._downloadExternalRepoFiles({
                    modelRoot,
                    targetFolder,
                    useDefaultPaths,
                });
            }
            if (!this.currentVersion || !DownloadManager.isVersionDownloadable(this.currentVersion)) {
                showToast('modals.model.versions.badges.onSiteOnlyTooltip', {}, 'warning');
                return;
            }

            // Multi-file selection: download all selected files sequentially,
            // reusing the chosen location for every file (#1058).
            if (this.selectedFiles.length > 1) {
                modalManager.closeModal('downloadModal');
                return this._downloadSelectedFilesSequentially({
                    modelRoot,
                    targetFolder,
                    useDefaultPaths,
                });
            }

            const fileParams = this.selectedFile ? {
                id: this.selectedFile.id,
                name: this.selectedFile.name || null,
                type: this.selectedFile.type || 'Model',
                format: this.selectedFile.metadata?.format || null,
                size: this.selectedFile.metadata?.size || null,
                fp: this.selectedFile.metadata?.fp || null,
            } : null;

            if (fileParams) {
                console.log('[download] startDownload (single): fileParams built from selectedFile — id=%s, type=%s, format=%s, size=%s, fp=%s',
                    fileParams.id, fileParams.type, fileParams.format, fileParams.size, fileParams.fp);
            } else {
                console.log('[download] startDownload (single): this.selectedFile is null — no file selection, will download primary/default file. version=%s has %d files',
                    this.currentVersion?.id, (this.currentVersion?.files || []).length);
            }

            modalManager.closeModal('downloadModal');

            return this.executeDownloadWithProgress({
                modelId: this.modelId,
                versionId: this.currentVersion.id,
                versionName: this.currentVersion.name,
                modelRoot,
                targetFolder,
                useDefaultPaths,
                source: this.source,
                fileParams,
                closeModal: true,
                wasLocallyOwned: this._computeWasLocallyOwned(this.versions),
            });
        }

        // Batch download mode
        const downloadItems = this.batchModels.filter(m => {
            if (m.error) return false;
            if (!m.selectedVersion) return false;
            // HF items have selectedVersion as a boolean marker + checked flag
            if (isExternalModelSource(m.source)) return m.checked !== false;
            if (!DownloadManager.isVersionDownloadable(m.selectedVersion)) return false;
            if (m.selectedFile && this._getWeightFiles(m.selectedVersion)
                .some(file => String(file.id) === String(m.selectedFile.id))) {
                return this._getRemainingFiles(m.selectedVersion)
                    .some(file => String(file.id) === String(m.selectedFile.id));
            }
            return !m.selectedVersion.existsLocally;
        });
        if (downloadItems.length === 0) {
            showToast('toast.loras.downloadCompleted', {}, 'info');
            modalManager.closeModal('downloadModal');
            return;
        }

        modalManager.closeModal('downloadModal');

        return this.executeBatchDownload(downloadItems, { modelRoot, targetFolder, useDefaultPaths });
    }

    async executeBatchDownload(downloadItems, { modelRoot, targetFolder, useDefaultPaths }) {
        const batchDownloadId = Date.now().toString();
        const wsProtocol = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
        const ws = new WebSocket(`${wsProtocol}${window.location.host}/ws/download-progress?id=${batchDownloadId}`);

        const loadingManager = state.loadingManager || this.loadingManager;
        const updateProgress = loadingManager.showDownloadProgress(downloadItems.length);

        let completedDownloads = 0;
        let failedDownloads = 0;
        let cancelled = false;
        const failedItems = [];
        // Successful CivitAI items are reconciled in place afterwards
        // (their cards can be matched by model id); externally-sourced items
        // keep the legacy full reload because they have no CivitAI identity
        // (#1078).
        const completedCivitaiItems = [];
        let externalCompletedCount = 0;

        loadingManager.showCancelButton(async () => {
            if (cancelled) return;
            cancelled = true;
            try {
                await this.apiClient.cancelDownload(batchDownloadId);
            } catch (e) {
                console.error('Cancel request failed:', e);
            }
        });

        ws.onmessage = (event) => {
            const data = JSON.parse(event.data);
            if (data.type === 'download_id') return;

            if (data.status === 'cancelled') {
                cancelled = true;
                return;
            }

            if (data.status === 'progress' && data.download_id?.startsWith(batchDownloadId)) {
                const current = downloadItems[completedDownloads + failedDownloads];
                const name = current?.selectedVersion?.name || current?.displayName || current?.filename || `#${completedDownloads + failedDownloads + 1}`;
                const metrics = {
                    bytesDownloaded: data.bytes_downloaded,
                    totalBytes: data.total_bytes,
                    bytesPerSecond: data.bytes_per_second,
                };
                updateProgress(data.progress, completedDownloads, name, metrics);
            }
        };

        await new Promise((resolve, reject) => {
            ws.onopen = resolve;
            ws.onerror = reject;
        });

        for (let i = 0; i < downloadItems.length; i++) {
            if (cancelled) break;

            const item = downloadItems[i];
            const name = item.displayName || item.filename || (item.selectedVersion?.name || `Model #${item.modelId}`);
            const isExternal = isExternalModelSource(item.source);

            updateProgress(0, completedDownloads, name);
            loadingManager.setStatus(`${i + 1}/${downloadItems.length}: ${name}`);

            try {
                let response;
                if (isExternal) {
                    const downloadId = Date.now().toString() + '_src_' + i;
                    const wsHf = new WebSocket(`${wsProtocol}${window.location.host}/ws/download-progress?id=${downloadId}`);
                    try {
                        await new Promise((resolve, reject) => {
                            wsHf.onopen = resolve;
                            wsHf.onerror = reject;
                        });
                        const snapshotCompleted = completedDownloads;
                        wsHf.onmessage = (event) => {
                            const data = JSON.parse(event.data);
                            if (this._applyMetadataStage(data, updateProgress, snapshotCompleted, name)) {
                                return;
                            }
                            if (data.status === 'progress') {
                                const metrics = {
                                    bytesDownloaded: data.bytes_downloaded,
                                    totalBytes: data.total_bytes,
                                    bytesPerSecond: data.bytes_per_second,
                                };
                                updateProgress(data.progress, snapshotCompleted, name, metrics);
                            }
                        };

                        response = await this.apiClient.downloadModelSource({
                            platform: item.platform || item.source,
                            repo: item.repo,
                            filename: item.filename,
                            revision: item.revision || this._defaultRevisionFor(item.platform || item.source),
                            modelRoot,
                            relativePath: targetFolder,
                            useDefaultPaths,
                            download_id: downloadId,
                        });
                    } finally {
                        wsHf.close();
                    }
                } else {
                    response = await this.apiClient.downloadModel(
                        item.modelId,
                        item.selectedVersion.id,
                        modelRoot,
                        targetFolder,
                        useDefaultPaths,
                        batchDownloadId,
                        item.source,
                        item.selectedFile && item.selectedVersion.files?.some(f => f.id === item.selectedFile.id)
                            ? {
                                id: item.selectedFile.id,
                                name: item.selectedFile.name || null,
                                type: item.selectedFile.type || 'Model',
                                format: item.selectedFile.metadata?.format || null,
                                size: item.selectedFile.metadata?.size || null,
                                fp: item.selectedFile.metadata?.fp || null,
                            }
                            : null
                    );
                }

                if (cancelled) break;

                if (!response.success) {
                    failedDownloads++;
                    failedItems.push({ item, error: response.error || 'Unknown error', name });
                } else {
                    completedDownloads++;
                    updateProgress(100, completedDownloads, '');
                    if (isExternal) {
                        externalCompletedCount++;
                    } else {
                        completedCivitaiItems.push(item);
                    }
                }
            } catch (err) {
                if (!cancelled) {
                    console.error(`Failed to download ${name}:`, err);
                    failedDownloads++;
                    failedItems.push({ item, error: err?.message || 'Unknown error', name });
                }
            }
        }

        ws.close();
        loadingManager.hide();

        if (cancelled) {
            showToast('toast.downloads.downloadStopped', {}, 'info',
                `Download cancelled. ${completedDownloads} item(s) completed.`);
        } else if (failedDownloads === 0) {
            showToast('toast.loras.allDownloadSuccessful', { count: completedDownloads }, 'success');
        } else {
            showDownloadBatchSummary({
                total: downloadItems.length,
                completed: completedDownloads,
                failedItems,
                onRetry: (failed) => this.executeBatchDownload(
                    failed.map((f) => f.item),
                    { modelRoot, targetFolder, useDefaultPaths }
                ),
            });
        }

        await this._reconcileBatchViewAfterDownload(completedCivitaiItems, externalCompletedCount);
    }

    async downloadVersionWithDefaults(modelType, modelId, versionId, { 
        versionName = '', 
        source = null,
        modelRoot = '',
        targetFolder = '',
        useDefaultPaths = null,
        useSaveDirAsRoot = false,
        isLatestVersion = null,
    } = {}) {
        console.warn('[download] downloadVersionWithDefaults: NO fileParams will be sent — backend will always use primary file. '
            + 'modelType=%s, modelId=%s, versionId=%s, versionName="%s"',
            modelType, modelId, versionId, versionName);

        try {
            this.apiClient = getModelApiClient(modelType);
        } catch (error) {
            this.apiClient = getModelApiClient();
        }

        this.modelId = modelId ? modelId.toString() : null;
        this.source = source;

        return this.executeDownloadWithProgress({
            modelId,
            versionId,
            versionName,
            modelRoot: modelRoot || '',
            targetFolder: targetFolder || '',
            useDefaultPaths: useDefaultPaths ?? !modelRoot,
            useSaveDirAsRoot,
            source,
            closeModal: false,
            isLatestVersion,
        });
    }

    async initializeFolderTree() {
        try {
            // Fetch unified folder tree, including empty directories so they
            // can be selected as download destinations
            const treeData = await this.apiClient.fetchUnifiedFolderTree({ includeEmpty: true });

            if (treeData.success) {
                // Load tree data into folder tree manager
                await this.folderTreeManager.loadTree(treeData.tree);
            } else {
                console.error('Failed to fetch folder tree:', treeData.error);
                showToast('toast.import.folderTreeFailed', {}, 'error');
            }
        } catch (error) {
            console.error('Error initializing folder tree:', error);
            showToast('toast.import.folderTreeError', {}, 'error');
        }
    }

    initializeFolderBrowser() {
        const folderBrowser = document.getElementById('folderBrowser');
        if (!folderBrowser) return;

        this.cleanupFolderBrowser();

        this.folderClickHandler = (event) => {
            const folderItem = event.target.closest('.folder-item');
            if (!folderItem) return;

            if (folderItem.classList.contains('selected')) {
                folderItem.classList.remove('selected');
                this.selectedFolder = '';
            } else {
                folderBrowser.querySelectorAll('.folder-item').forEach(f =>
                    f.classList.remove('selected'));
                folderItem.classList.add('selected');
                this.selectedFolder = folderItem.dataset.folder;
            }

            this.updateTargetPath();
        };

        folderBrowser.addEventListener('click', this.folderClickHandler);

        const modelRoot = document.getElementById('modelRoot');
        const newFolder = document.getElementById('newFolder');

        modelRoot.addEventListener('change', this.updateTargetPath);
        newFolder.addEventListener('input', this.updateTargetPath);

        this.updateTargetPath();
    }

    cleanupFolderBrowser() {
        if (this.folderClickHandler) {
            const folderBrowser = document.getElementById('folderBrowser');
            if (folderBrowser) {
                folderBrowser.removeEventListener('click', this.folderClickHandler);
                this.folderClickHandler = null;
            }
        }

        const modelRoot = document.getElementById('modelRoot');
        const newFolder = document.getElementById('newFolder');

        if (modelRoot) modelRoot.removeEventListener('change', this.updateTargetPath);
        if (newFolder) newFolder.removeEventListener('input', this.updateTargetPath);
    }

    updateTargetPath() {
        const pathDisplay = document.getElementById('targetPathDisplay');
        const modelRoot = document.getElementById('modelRoot').value;
        const config = this.apiClient.apiConfig.config;

        const subtypeDisplay = this._getEffectiveIsDiffusionModel() ? 'Diffusion Model' : config.displayName;
        let fullPath = modelRoot || translate('modals.download.selectTypeRoot', { type: subtypeDisplay });

        if (modelRoot) {
            if (this.useDefaultPath) {
                try {
                    const singularType = this._getEffectiveIsDiffusionModel()
                        ? 'unet'
                        : this.apiClient.modelType.replace(/s$/, '');
                    const templates = state.global?.settings?.download_path_templates;
                    const template = templates?.[singularType];
                    // An empty or absent template means a flat layout: keep the
                    // root as-is instead of appending "/undefined" or a
                    // dangling slash.
                    if (template) {
                        fullPath += `/${template}`;
                    }
                } catch (error) {
                    console.error('Failed to fetch template:', error);
                    fullPath += '/' + translate('modals.download.autoOrganizedPath');
                }
            } else {
                // Show manual path selection
                const selectedPath = this.folderTreeManager ? this.folderTreeManager.getSelectedPath() : '';
                if (selectedPath) {
                    fullPath += '/' + selectedPath;
                }
            }
        }

        pathDisplay.innerHTML = `<span class="path-text">${fullPath}</span>`;
    }
}

// Create global instance
export const downloadManager = new DownloadManager();

// Expose to window for browser extension integration
if (typeof window !== 'undefined') {
    window.downloadManager = downloadManager;
}
