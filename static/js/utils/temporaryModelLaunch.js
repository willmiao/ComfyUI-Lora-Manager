import { state } from '../state/index.js';

export function parseTemporaryModelLaunch(search = window.location.search) {
    const params = new URLSearchParams(search);
    const baseModels = [...new Set(
        params.getAll('base_model')
            .map(value => value.trim())
            .filter(Boolean)
    )];
    const folder = params.has('folder') ? params.get('folder').trim() : null;

    if (!baseModels.length && folder === null) {
        return null;
    }

    return {
        baseModels,
        folder,
        libraryWide: folder === null,
    };
}

export function applyTemporaryModelLaunch(pageType, {
    search = window.location.search,
    pageState = state.pages[pageType],
    filterManager = window.filterManager,
} = {}) {
    const temporaryLaunch = parseTemporaryModelLaunch(search);
    if (!temporaryLaunch) {
        return null;
    }

    pageState.temporaryLaunch = temporaryLaunch;
    pageState.activeFolder = temporaryLaunch.folder;

    if (!temporaryLaunch.baseModels.length) {
        return temporaryLaunch;
    }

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
