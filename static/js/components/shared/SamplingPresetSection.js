import { state } from '../../state/index.js';
import { sendGenParamsToWorkflow, showToast } from '../../utils/uiHelpers.js';
import { translate } from '../../utils/i18nHelpers.js';
import { createSelectDropdown } from './SelectDropdown.js';
import { escapeAttribute } from './utils.js';

const DEFAULT_CUSTOM = {
    steps: 20,
    cfg: 7,
    sampler: 'euler',
    scheduler: 'normal',
};
const FIELDS = ['steps', 'cfg', 'sampler', 'scheduler'];
const SAMPLER_OPTIONS = [
    'euler', 'euler_cfg_pp', 'euler_ancestral', 'euler_ancestral_cfg_pp',
    'heun', 'heunpp2', 'exp_heun_2_x0', 'exp_heun_2_x0_sde', 'dpm_2',
    'dpm_2_ancestral', 'lms', 'dpm_fast', 'dpm_adaptive', 'dpmpp_2s_ancestral',
    'dpmpp_2s_ancestral_cfg_pp', 'dpmpp_sde', 'dpmpp_sde_gpu', 'dpmpp_2m',
    'dpmpp_2m_cfg_pp', 'dpmpp_2m_sde', 'dpmpp_2m_sde_gpu', 'dpmpp_2m_sde_heun',
    'dpmpp_2m_sde_heun_gpu', 'dpmpp_3m_sde', 'dpmpp_3m_sde_gpu', 'ddpm', 'lcm',
    'ipndm', 'ipndm_v', 'deis', 'cfgpp_ud10_ab', 'res_multistep',
    'res_multistep_cfg_pp', 'res_multistep_ancestral', 'res_multistep_ancestral_cfg_pp',
    'gradient_estimation', 'gradient_estimation_cfg_pp', 'er_sde', 'seeds_2',
    'seeds_3', 'sa_solver', 'sa_solver_pece', 'ddim', 'uni_pc', 'uni_pc_bh2',
];
const SCHEDULER_OPTIONS = [
    'simple', 'sgm_uniform', 'karras', 'exponential', 'ddim_uniform', 'beta',
    'normal', 'linear_quadratic', 'kl_optimal',
];

function t(key, fallback, params = {}) {
    return translate(`modals.model.samplingPresets.${key}`, params, fallback);
}

function fieldMarkup(field) {
    const labels = {
        steps: t('steps', 'Steps'),
        cfg: t('cfg', 'CFG'),
        sampler: t('sampler', 'Sampler'),
        scheduler: t('scheduler', 'Scheduler'),
    };
    const numeric = field === 'steps' || field === 'cfg';
    const options = field === 'sampler' ? SAMPLER_OPTIONS : SCHEDULER_OPTIONS;
    const control = numeric
        ? `<input type="number" data-sampling-field="${field}" class="is-hidden"
            ${field === 'steps' ? 'min="1" step="1"' : 'min="0" step="0.1"'}>`
        : `<select data-sampling-field="${field}" class="is-hidden" aria-label="${escapeAttribute(labels[field])}">
            ${options.map((value) => `<option value="${value}">${value}</option>`).join('')}
        </select>`;
    return `
        <div class="sampling-preset-field">
            <span class="sampling-preset-field-label">${labels[field]}</span>
            <span class="sampling-preset-value" data-sampling-value="${field}">—</span>
            ${control}
        </div>`;
}

function setFieldValue(control, value, dropdown = null) {
    const normalized = String(value ?? '');
    if (control.tagName === 'SELECT') {
        for (const option of [...control.options]) {
            if (option.dataset.nonStandard) option.remove();
        }
        if (normalized && ![...control.options].some((option) => option.value === normalized)) {
            const option = control.ownerDocument.createElement('option');
            option.value = normalized;
            option.textContent = normalized;
            option.dataset.nonStandard = 'true';
            control.appendChild(option);
        }
    }
    if (dropdown) {
        dropdown.setValue(normalized);
    } else {
        control.value = normalized;
    }
}

export function renderSamplingPresetSection() {
    return `
        <div class="info-item full-width sampling-presets-section">
            <div class="sampling-presets-header">
                <label>${t('title', 'Sampling Preset')}</label>
                <div class="sampling-presets-header-actions">
                    <div class="sampling-presets-mode" role="group" aria-label="${t('title', 'Sampling Preset')}">
                        <button type="button" data-preset-mode="recommended" aria-pressed="true">${t('recommended', 'Recommended')}</button>
                        <button type="button" data-preset-mode="custom" aria-pressed="false">${t('custom', 'Custom')}</button>
                    </div>
                    <button type="button" class="sampling-presets-icon-btn" data-sampling-send
                        title="${t('send', 'Send Preset to Workflow')}" aria-label="${t('send', 'Send Preset to Workflow')}">
                        <i class="fas fa-paper-plane" aria-hidden="true"></i>
                    </button>
                    <button type="button" class="sampling-presets-action-btn" data-sampling-save>
                        <i class="fas fa-pencil-alt" data-sampling-save-icon aria-hidden="true"></i>
                    </button>
                </div>
            </div>
            <div class="sampling-presets-source" data-sampling-source role="status"></div>
            <div class="sampling-presets-fields">${FIELDS.map(fieldMarkup).join('')}</div>
        </div>`;
}

export function setupSamplingPresetSection(model, { modalId = 'modelModal' } = {}) {
    const root = document.querySelector(`#${modalId} .sampling-presets-section`);
    if (!root) return null;

    const modeButtons = [...root.querySelectorAll('[data-preset-mode]')];
    const source = root.querySelector('[data-sampling-source]');
    const saveButton = root.querySelector('[data-sampling-save]');
    const saveIcon = root.querySelector('[data-sampling-save-icon]');
    const sendButton = root.querySelector('[data-sampling-send]');
    const inputs = Object.fromEntries(
        FIELDS.map((field) => [field, root.querySelector(`[data-sampling-field="${field}"]`)]),
    );
    const valueDisplays = Object.fromEntries(
        FIELDS.map((field) => [field, root.querySelector(`[data-sampling-value="${field}"]`)]),
    );
    const dropdowns = Object.fromEntries(
        FIELDS
            .filter((field) => inputs[field]?.tagName === 'SELECT')
            .map((field) => [field, createSelectDropdown(inputs[field])])
            .filter(([, dropdown]) => Boolean(dropdown)),
    );
    let selectedMode = 'recommended';
    let recommended = {
        values: {},
        status: 'no_metadata',
        example_count: 0,
        examples_with_metadata: 0,
    };
    let custom = model.sampling_presets?.custom || null;
    let customDraft = null;
    let dirty = false;
    let loading = false;
    let saving = false;
    let saveFeedback = null;
    let saveFeedbackTimer = null;
    let loadFailed = false;
    let destroyed = false;

    const customValues = () => {
        if (custom && !dirty) return custom;
        if (!customDraft) {
            customDraft = { ...DEFAULT_CUSTOM, ...(recommended.values || {}), ...(custom || {}) };
        }
        return customDraft;
    };

    const selectedValues = () => (
        selectedMode === 'recommended' ? recommended.values || {} : customValues()
    );

    const recommendedStatusText = () => {
        if (loadFailed) return t('loadFailed', 'Failed to load sampling presets');
        const count = recommended.examples_with_metadata || 0;
        if (recommended.status === 'available') {
            return t('inferred', 'Inferred from sampling metadata in {count} example images', { count });
        }
        if (recommended.status === 'partial') {
            return t('inferredPartial', 'Partially inferred from {count} example images; some fields are unavailable', { count });
        }
        if (recommended.status === 'no_examples') {
            return t('noExamples', 'No example images are available for this model');
        }
        if (recommended.status === 'no_sampling_metadata') {
            return t('noSamplingMetadata', 'Example images do not contain sampling parameters');
        }
        return t('noMetadata', 'No model metadata is available to infer a recommended preset');
    };

    const resetSaveFeedback = () => {
        clearTimeout(saveFeedbackTimer);
        saveFeedbackTimer = null;
        saveFeedback = null;
    };

    const showSaveFeedback = (feedback) => {
        resetSaveFeedback();
        saveFeedback = feedback;
        render();
        saveFeedbackTimer = setTimeout(() => {
            saveFeedback = null;
            saveFeedbackTimer = null;
            if (!destroyed && root.isConnected) render();
        }, feedback === 'success' ? 1800 : 2500);
    };

    const render = () => {
        const isRecommended = selectedMode === 'recommended';
        const busy = loading || saving;
        const values = selectedValues();
        for (const button of modeButtons) {
            const active = button.dataset.presetMode === selectedMode;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', String(active));
        }
        for (const field of FIELDS) {
            const value = values[field] ?? '—';
            valueDisplays[field].textContent = value;
            valueDisplays[field].title = String(value);
            valueDisplays[field].classList.toggle('is-hidden', !isRecommended);
            setFieldValue(inputs[field], values[field], dropdowns[field]);
            if (dropdowns[field]) {
                dropdowns[field].setDisabled(busy);
            } else {
                inputs[field].disabled = busy;
            }
            inputs[field].classList.toggle('is-hidden', isRecommended);
            dropdowns[field]?.element.classList.toggle('is-hidden', isRecommended);
        }
        source.textContent = isRecommended
            ? recommendedStatusText()
            : custom
                ? t('customSaved', 'Saved in this model\'s metadata')
                : t('customNew', 'Create your own settings for this model');
        source.dataset.status = isRecommended ? recommended.status : 'custom';
        source.title = source.textContent;

        saveButton.disabled = busy || (!isRecommended && !dirty && Boolean(custom));
        let actionLabel;
        let actionIcon;
        if (saving) {
            actionLabel = t('saving', 'Saving...');
            actionIcon = 'fa-spinner fa-spin';
        } else if (saveFeedback === 'success') {
            actionLabel = t('saved', 'Custom preset saved');
            actionIcon = 'fa-check';
        } else if (saveFeedback === 'error') {
            actionLabel = t('saveFailed', 'Failed to save custom preset');
            actionIcon = 'fa-triangle-exclamation';
        } else if (isRecommended) {
            actionLabel = custom ? t('editCustom', 'Edit Custom') : t('create', 'Create Custom');
            actionIcon = 'fa-pencil-alt';
        } else {
            actionLabel = custom ? t('update', 'Update') : t('saveCustom', 'Save');
            actionIcon = 'fa-save';
        }
        saveIcon.className = `fas ${actionIcon}`;
        saveButton.dataset.state = saving ? 'saving' : saveFeedback || 'idle';
        saveButton.title = actionLabel;
        saveButton.setAttribute('aria-label', actionLabel);

        const hasValues = FIELDS.some((field) => values[field] !== undefined && values[field] !== null && values[field] !== '');
        const standalone = Boolean(state.global?.settings?.standalone_mode);
        sendButton.disabled = busy || standalone || !hasValues;
        sendButton.title = standalone
            ? t('sendStandalone', 'Cannot interact with ComfyUI in standalone mode')
            : hasValues
                ? t('send', 'Send Preset to Workflow')
                : t('sendEmpty', 'No sampling parameters to send');
    };

    const load = async () => {
        loading = true;
        loadFailed = false;
        render();
        try {
            const response = await fetch(
                `/api/lm/checkpoints/sampling-presets?file_path=${encodeURIComponent(model.file_path)}`,
            );
            const data = await response.json();
            if (!response.ok || data.success === false) {
                throw new Error(data.error || t('loadFailed', 'Failed to load sampling presets'));
            }
            if (!root.isConnected) return;
            recommended = data.recommended || recommended;
            custom = data.custom || null;
            customDraft = null;
            dirty = false;
        } catch (error) {
            console.error('Failed to load sampling presets:', error);
            loadFailed = true;
            showToast('modals.model.samplingPresets.loadFailed', {}, 'error', 'Failed to load sampling presets');
        } finally {
            loading = false;
            if (!destroyed && root.isConnected) render();
        }
    };

    for (const button of modeButtons) {
        button.addEventListener('click', () => {
            selectedMode = button.dataset.presetMode;
            dirty = false;
            customDraft = null;
            resetSaveFeedback();
            render();
        });
    }

    for (const field of FIELDS) {
        const eventName = field === 'steps' || field === 'cfg' ? 'input' : 'change';
        inputs[field].addEventListener(eventName, () => {
            const values = { ...customValues() };
            values[field] = field === 'steps' || field === 'cfg'
                ? Number(inputs[field].value)
                : inputs[field].value;
            customDraft = values;
            dirty = true;
            resetSaveFeedback();
            saveButton.disabled = false;
        });
    }

    saveButton.addEventListener('click', async () => {
        if (selectedMode === 'recommended') {
            selectedMode = 'custom';
            customDraft = { ...DEFAULT_CUSTOM, ...(recommended.values || {}), ...(custom || {}) };
            dirty = !custom;
            resetSaveFeedback();
            render();
            return;
        }

        const preset = { ...customValues() };
        resetSaveFeedback();
        saving = true;
        render();
        try {
            const response = await fetch('/api/lm/checkpoints/sampling-presets/custom', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ file_path: model.file_path, preset }),
            });
            const data = await response.json();
            if (!response.ok || data.success === false) {
                throw new Error(data.error || t('saveFailed', 'Failed to save custom preset'));
            }
            custom = data.custom;
            customDraft = null;
            dirty = false;
            model.sampling_presets = {
                ...(model.sampling_presets || {}),
                custom,
            };
            state.virtualScroller?.updateSingleItem?.(model.file_path, {
                sampling_presets: model.sampling_presets,
            });
            showSaveFeedback('success');
        } catch (error) {
            console.error('Failed to save custom sampling preset:', error);
            showSaveFeedback('error');
            showToast('modals.model.samplingPresets.saveFailed', {}, 'error', 'Failed to save custom preset');
        } finally {
            saving = false;
            if (!destroyed && root.isConnected) render();
        }
    });

    sendButton.addEventListener('click', async () => {
        await sendGenParamsToWorkflow({ ...selectedValues() });
    });

    render();
    void load();
    return {
        load,
        render,
        selectedValues,
        destroy: () => {
            destroyed = true;
            clearTimeout(saveFeedbackTimer);
            saveFeedbackTimer = null;
            for (const dropdown of Object.values(dropdowns)) {
                dropdown?.destroy?.();
            }
        },
    };
}
