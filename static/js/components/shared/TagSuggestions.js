import { translate } from '../../utils/i18nHelpers.js';

export function parseCustomTagSuggestions(raw = '') {
    if (typeof raw !== 'string') {
        return [];
    }

    const tags = [];
    const seen = new Set();
    raw.replace(/\n/g, ',').split(',').forEach((part) => {
        const tag = part.trim();
        const normalized = tag.toLowerCase();
        if (tag && !seen.has(normalized)) {
            seen.add(normalized);
            tags.push(tag);
        }
    });
    return tags;
}

function isTagAdded(tag, existingTags) {
    const normalized = tag.toLowerCase();
    return existingTags.some((existingTag) =>
        typeof existingTag === 'string' && existingTag.toLowerCase() === normalized
    );
}

export function updateTagSuggestionStates(root, existingTags, onAdd) {
    root.querySelectorAll('.metadata-suggestion-item').forEach((item) => {
        const tag = item.dataset.tag || '';
        const isAdded = isTagAdded(tag, existingTags);
        item.classList.toggle('already-added', isAdded);

        let indicator = item.querySelector('.added-indicator');
        if (isAdded && !indicator) {
            indicator = document.createElement('span');
            indicator.className = 'added-indicator';
            indicator.innerHTML = '<i class="fas fa-check"></i>';
            item.appendChild(indicator);
        } else if (!isAdded && indicator) {
            indicator.remove();
        }

        item.onclick = isAdded ? null : () => onAdd(tag);
    });
}

export function renderTagSuggestionGroups(
    container,
    { customTags = [], priorityTags = [] },
    existingTags,
    onAdd,
) {
    container.innerHTML = '';

    const groups = [
        {
            key: 'custom',
            label: translate('settings.tagSortOrder.title', {}, 'Custom Tag Order'),
            tags: customTags,
        },
        {
            key: 'priority',
            label: translate('settings.priorityTags.title', {}, 'Priority Tags'),
            tags: priorityTags,
        },
    ];

    groups.forEach((group) => {
        if (!group.tags.length) {
            return;
        }

        const section = document.createElement('div');
        section.className = 'metadata-suggestion-group';
        section.dataset.suggestionGroup = group.key;

        const title = document.createElement('div');
        title.className = 'metadata-suggestion-group-title';
        title.textContent = group.label;
        section.appendChild(title);

        const items = document.createElement('div');
        items.className = 'metadata-suggestion-group-items';
        group.tags.forEach((tag) => {
            const item = document.createElement('div');
            item.className = 'metadata-suggestion-item';
            item.dataset.tag = tag;
            item.title = tag;

            const text = document.createElement('span');
            text.className = 'metadata-suggestion-text';
            text.textContent = tag;
            item.appendChild(text);
            items.appendChild(item);
        });

        section.appendChild(items);
        container.appendChild(section);
    });

    updateTagSuggestionStates(container, existingTags, onAdd);
}
