import { state } from '../state/index.js';

export function parseTemporaryLoraLaunch(search = window.location.search) {
    const baseModels = [...new Set(
        new URLSearchParams(search)
            .getAll('base_model')
            .map(value => value.trim())
            .filter(Boolean)
    )];

    if (!baseModels.length) {
        return null;
    }

    return {
        baseModels,
        libraryWide: true,
    };
}

export function applyTemporaryLoraLaunch({
    search = window.location.search,
    pageState = state.pages.loras,
    filterManager = window.filterManager,
} = {}) {
    const temporaryLaunch = parseTemporaryLoraLaunch(search);
    if (!temporaryLaunch) {
        return null;
    }

    pageState.temporaryLaunch = temporaryLaunch;
    pageState.activeFolder = null;

    if (filterManager) {
        filterManager.applyTemporaryBaseModelFilter(temporaryLaunch.baseModels);
    } else {
        pageState.filters = {
            ...pageState.filters,
            baseModel: [...temporaryLaunch.baseModels],
        };
    }

    return temporaryLaunch;
}
