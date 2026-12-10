import { translate } from '../utils/i18nHelpers.js';
import { buildLoraSyntax, copyToClipboard, showToast } from '../utils/uiHelpers.js';
import { state } from '../state/index.js';
import { getMatureBlurThreshold } from '../utils/constants.js';
import { showModelModal } from './shared/ModelModal.js';

const POLL_MS = 2000;
// Time for ComfyUI to apply a websocket update before reading the state back
const APPLY_DELAY_MS = 200;
const SEARCH_DELAY_MS = 200;
const SEARCH_LIMIT = 20;
const NO_PREVIEW = '/loras_static/images/no-preview.png';

const t = (key, fallback) => translate(`workflowPanel.${key}`, {}, fallback);

function el(tag, className, props = {}) {
    return Object.assign(document.createElement(tag), { className, ...props });
}

// Name as written in LoRA syntax: folder path with forward slashes, no extension
const itemName = (item) => (item.folder ? `${item.folder}/${item.file_name}` : item.file_name);
const normalizeName = (name) => name.replace(/\\/g, '/').replace(/\.(safetensors|ckpt|pt|bin)$/i, '');

async function searchLoras(query, params, baseModels = []) {
    const search = new URLSearchParams({ page: 1, search: query, ...params });
    baseModels.forEach((base) => search.append('base_model', base));
    const response = await fetch(`/api/lm/loras/list?${search}`);
    return (await response.json()).items ?? [];
}

/**
 * The model modal saves through the card grid of the model pages. Stand in for
 * it here: a hidden card holds the usage tips the preset editor reads.
 */
function createModelOpener(onChange) {
    const card = el('div', 'model-card');
    // .model-card sets its own display, which overrides the hidden attribute
    card.style.display = 'none';
    document.body.append(card);
    let opened = null;

    state.virtualScroller = {
        updateSingleItem(filePath, updates) {
            Object.assign(opened, updates);
            card.dataset.usage_tips = opened.usage_tips || '{}';
            onChange();
            return true;
        },
        removeItemByFilePath() {},
        showGridLoading() {},
        hideGridLoading() {},
        refreshWithData() {},
    };

    return async (item) => {
        opened = item;
        card.dataset.filepath = item.file_path;
        card.dataset.usage_tips = item.usage_tips || '{}';
        await showModelModal(item, 'loras');

        const preview = renderPreview(item);
        preview.classList.add('workflow-loras-modal-preview');
        const video = preview.querySelector('video');
        if (video) video.autoplay = true;
        document.querySelector('#modelModal .info-grid').before(preview);
    };
}

function renderPreview(item) {
    const url = item.preview_url || NO_PREVIEW;
    let media;
    if (/\.(mp4|webm)$/i.test(url)) {
        media = el('video', '', { src: url, muted: true, loop: true, preload: 'metadata' });
        media.addEventListener('mouseenter', () => media.play());
        media.addEventListener('mouseleave', () => media.pause());
    } else {
        media = el('img', '', { src: url, alt: '', loading: 'lazy' });
        media.addEventListener('error', () => { media.src = NO_PREVIEW; }, { once: true });
    }
    const settings = state.global.settings;
    media.classList.toggle(
        'blurred',
        Boolean(settings.blur_mature_content) && item.preview_nsfw_level >= getMatureBlurThreshold(settings),
    );
    const frame = el('span', 'workflow-loras-preview');
    frame.append(media);
    return frame;
}

export function initWorkflowLoras(root) {
    // After an edit in the model modal: drop cached models and redraw on the next poll
    const openModel = createModelOpener(() => {
        library.clear();
        rendered = null;
    });
    const body = el('div', 'workflow-loras-body');
    const target = el('select', 'workflow-loras-target', { title: t('targetNode', 'Node to add to'), hidden: true });
    const search = el('input', 'workflow-loras-search', {
        type: 'search',
        placeholder: t('search', 'Search a LoRA to add'),
    });
    const baseFilter = el('select', 'workflow-loras-target', { title: t('baseModel', 'Base model') });
    const nodeOption = new Option(t('baseAsNode', 'Same as in node'), 'node');
    baseFilter.append(nodeOption, new Option(t('baseAll', 'All base models'), ''));
    fetch('/api/lm/loras/base-models?limit=100')
        .then((response) => response.json())
        .then((data) => baseFilter.append(...(data.base_models ?? []).map(({ name }) => new Option(name))))
        .catch((error) => console.error('Failed to read base models:', error));
    const results = el('div', 'workflow-loras-results');
    const adder = el('div', 'workflow-loras-adder', { hidden: true });
    adder.append(target, baseFilter, search, results);
    root.append(adder, body);

    let timer = null;
    let rendered = null;
    let nodes = [];
    let found = [];
    let searchTimer = null;
    let searchId = 0;
    // Base models of the LoRAs already in the target node
    let nodeBases = [];

    const nodeKey = (node) => `${node.graph_id}:${node.id}`;
    const nodeLabel = (node) => `${node.graph_name ? `${node.graph_name} / ` : ''}${node.title} #${node.id}`;
    const targetNode = () => nodes.find((node) => nodeKey(node) === target.value);

    async function refresh() {
        clearTimeout(timer);
        if (!document.hidden) {
            let latest = [];
            try {
                const response = await fetch('/api/lm/get-registry?refresh=1');
                const result = await response.json();
                latest = Object.values(result.data?.nodes ?? {})
                    .filter((node) => node.capabilities?.supports_lora);
            } catch (error) {
                console.error('Failed to read workflow LoRAs:', error);
            }
            render(latest);
        }
        clearTimeout(timer);
        timer = setTimeout(refresh, POLL_MS);
    }

    async function send(url, node, payload) {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...payload, node_ids: [{ node_id: node.id, graph_id: node.graph_id }] }),
        });
        if (!response.ok) {
            showToast('workflowPanel.failed', {}, 'error');
        }
        clearTimeout(timer);
        timer = setTimeout(refresh, APPLY_DELAY_MS);
    }

    const edit = (node, change) => send('/api/lm/update-node-widget', node, { action: 'edit_lora', value: change });

    async function add(item) {
        const node = targetNode();
        if (!node) return;
        await send('/api/lm/update-lora-code', node, {
            lora_code: buildLoraSyntax(itemName(item), JSON.parse(item.usage_tips || '{}')),
            mode: 'append',
        });
    }

    // Nodes only store the LoRA name, so look the model up in the library.
    // Cached because the node list is redrawn on every change.
    const library = new Map();

    function findByName(name) {
        if (!library.has(name)) {
            library.set(name, lookUp(name).then((item) => {
                // Not in the library yet: look again on the next redraw
                if (!item) library.delete(name);
                return item;
            }));
        }
        return library.get(name);
    }

    async function lookUp(name) {
        const wanted = normalizeName(name);
        const fileName = wanted.split('/').pop();
        const items = await searchLoras(fileName, { page_size: 100, search_modelname: false });
        return items.find((entry) => itemName(entry) === wanted)
            ?? items.find((entry) => entry.file_name === fileName);
    }

    async function openByName(name) {
        const item = await findByName(name);
        if (!item) {
            showToast('workflowPanel.notFound', {}, 'warning');
            return;
        }
        await openModel(item);
    }

    function renderCard(item, present) {
        const open = el('button', 'workflow-loras-open', { type: 'button', title: itemName(item) });
        open.append(
            renderPreview(item),
            el('span', 'workflow-loras-card-name', { textContent: item.model_name }),
            el('span', 'workflow-loras-card-base', { textContent: item.base_model }),
        );
        open.addEventListener('click', () => openModel(item));

        const addButton = el('button', 'workflow-loras-add', { type: 'button', title: t('add', 'Add to node') });
        // The node stores either the folder path or the bare file name
        addButton.disabled = present.has(itemName(item)) || present.has(item.file_name);
        addButton.append(el('i', addButton.disabled ? 'fas fa-check' : 'fas fa-plus'));
        addButton.addEventListener('click', () => add(item));

        const card = el('div', 'workflow-loras-card');
        card.append(open, addButton);
        return card;
    }

    function renderResults() {
        const present = new Set((targetNode()?.capabilities.loras ?? []).map((lora) => lora.name));
        results.replaceChildren(...found.map((item) => renderCard(item, present)));
        if (found.length === 0 && search.value.trim()) {
            results.append(el('p', '', { textContent: t('noResults', 'Nothing found') }));
        }
    }

    async function updateNodeBases() {
        const loras = targetNode()?.capabilities.loras ?? [];
        const items = await Promise.all(loras.map((lora) => findByName(lora.name)));
        const bases = [...new Set(items.map((item) => item?.base_model).filter((base) => base && base !== 'Unknown'))];
        if (bases.join() === nodeBases.join()) return;
        nodeBases = bases;
        nodeOption.text = bases.length
            ? `${t('baseAsNode', 'Same as in node')}: ${bases.join(', ')}`
            : t('baseAsNode', 'Same as in node');
        if (baseFilter.value === 'node') await runSearch();
    }

    async function runSearch() {
        const query = search.value.trim();
        const id = ++searchId;
        let bases = baseFilter.value ? [baseFilter.value] : [];
        if (baseFilter.value === 'node') bases = nodeBases;
        let items = [];
        if (query) {
            try {
                items = await searchLoras(query, { page_size: SEARCH_LIMIT }, bases);
            } catch (error) {
                console.error('Failed to search LoRAs:', error);
            }
        }
        // The query or the filter changed while this one was loading
        if (id !== searchId) return;
        found = items;
        renderResults();
    }

    search.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(runSearch, SEARCH_DELAY_MS);
    });
    target.addEventListener('change', () => {
        renderResults();
        updateNodeBases();
    });
    baseFilter.addEventListener('change', runSearch);

    function renderLora(node, lora) {
        const row = el('div', 'workflow-loras-row');
        row.classList.toggle('inactive', !lora.active);

        const active = el('input', '', {
            type: 'checkbox',
            checked: lora.active,
            title: t('toggle', 'Enable or disable'),
        });
        active.addEventListener('change', () => edit(node, { name: lora.name, active: active.checked }));

        const strength = el('input', 'workflow-loras-strength', {
            type: 'number',
            step: '0.05',
            value: lora.strength,
            title: t('strength', 'Strength'),
        });
        strength.addEventListener('change', () => {
            if (strength.value === '') return;
            edit(node, { name: lora.name, strength: Number(strength.value) });
        });

        const remove = el('button', 'workflow-loras-remove', {
            type: 'button',
            title: t('remove', 'Remove from node'),
        });
        remove.append(el('i', 'fas fa-times'));
        remove.addEventListener('click', () => edit(node, { name: lora.name, remove: true }));

        const name = el('button', 'workflow-loras-name', { type: 'button', title: lora.name });
        const thumb = el('span', 'workflow-loras-thumb');
        name.append(thumb, el('span', '', { textContent: lora.name }));
        findByName(lora.name).then((item) => {
            if (item) thumb.append(renderPreview(item));
        });
        name.addEventListener('click', () => openByName(lora.name));

        row.append(active, name, strength, remove);

        const words = el('div', 'workflow-loras-words');
        findByName(lora.name).then((item) => {
            words.append(...(item?.civitai?.trainedWords ?? []).map(renderWord));
        });

        const entry = el('div', 'workflow-loras-entry');
        entry.append(row, words);
        return entry;
    }

    function renderWord(word) {
        const button = el('button', 'workflow-loras-word', {
            type: 'button',
            textContent: word,
            title: `${t('copyWord', 'Copy trigger word')}: ${word}`,
        });
        button.addEventListener('click', () => copyToClipboard(word));
        return button;
    }

    function renderNode(node) {
        const section = el('section', 'workflow-loras-node');
        const heading = el('h4', '', { textContent: nodeLabel(node) });
        // ComfyUI node mode: 2 = muted, 4 = bypassed
        if (node.mode === 2 || node.mode === 4) {
            section.classList.add('inactive');
            heading.title = t('nodeDisabled', 'Node is muted or bypassed');
        }
        section.append(heading);

        const loras = node.capabilities.loras ?? [];
        if (loras.length === 0) {
            section.append(el('p', '', { textContent: t('emptyNode', 'No LoRAs in this node') }));
        } else {
            section.append(...loras.map((lora) => renderLora(node, lora)));
        }
        return section;
    }

    function render(latest) {
        const snapshot = JSON.stringify(latest);
        // Do not replace a field the user is typing in
        if (snapshot === rendered || body.querySelector('.workflow-loras-strength:focus')) return;
        rendered = snapshot;
        nodes = latest;

        const selected = target.value;
        target.replaceChildren(...nodes.map((node) => new Option(nodeLabel(node), nodeKey(node))));
        if (targetNode() === undefined && nodes.length > 0) target.value = nodeKey(nodes[0]);
        if (nodes.some((node) => nodeKey(node) === selected)) target.value = selected;
        target.hidden = nodes.length < 2;
        adder.hidden = nodes.length === 0;
        renderResults();
        updateNodeBases();

        if (nodes.length === 0) {
            body.replaceChildren(el('p', '', {
                textContent: t('noNodes', 'No Lora Manager LoRA nodes found. Open your workflow in ComfyUI.'),
            }));
        } else {
            body.replaceChildren(...nodes.map(renderNode));
        }
    }

    refresh();
}
