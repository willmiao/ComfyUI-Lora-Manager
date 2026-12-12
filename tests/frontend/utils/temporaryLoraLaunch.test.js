import { describe, expect, it, vi } from 'vitest';
import {
  applyTemporaryLoraLaunch,
  parseTemporaryLoraLaunch,
} from '../../../static/js/utils/temporaryLoraLaunch.js';

function createPageState() {
  return {
    activeFolder: 'Z-Image Turbo',
    temporaryLaunch: null,
    filters: {
      baseModel: ['Pony'],
      tags: { anime: 'include' },
    },
  };
}

describe('temporaryLoraLaunch', () => {
  it('does nothing without launch parameters', () => {
    const pageState = createPageState();
    const filterManager = { applyTemporaryBaseModelFilter: vi.fn() };

    expect(applyTemporaryLoraLaunch({ search: '', pageState, filterManager })).toBeNull();
    expect(pageState.activeFolder).toBe('Z-Image Turbo');
    expect(pageState.temporaryLaunch).toBeNull();
    expect(filterManager.applyTemporaryBaseModelFilter).not.toHaveBeenCalled();
  });

  it('parses encoded, repeated, trimmed and duplicate values', () => {
    expect(parseTemporaryLoraLaunch(
      '?base_model=Flux.1%20D&base_model=%20Krea%202%20&base_model=Flux.1%20D&base_model='
    )).toEqual({
      baseModels: ['Flux.1 D', 'Krea 2'],
      folder: null,
      libraryWide: true,
    });
  });

  it('replaces the initial base model filter and suspends the folder without storage writes', () => {
    localStorage.setItem('lora_manager_loras_activeFolder', '"Z-Image Turbo"');
    localStorage.setItem('lora_manager_loras_filters', JSON.stringify({
      baseModel: ['Pony'],
      tags: { anime: 'include' },
    }));
    const storedState = { ...localStorage };
    const pageState = createPageState();
    const filterManager = {
      applyTemporaryBaseModelFilter: vi.fn(baseModels => {
        pageState.filters = {
          ...pageState.filters,
          baseModel: [...baseModels],
        };
      }),
    };

    const result = applyTemporaryLoraLaunch({
      search: '?base_model=Flux.1%20D',
      pageState,
      filterManager,
    });

    expect(result).toEqual({ baseModels: ['Flux.1 D'], folder: null, libraryWide: true });
    expect(pageState.temporaryLaunch).toBe(result);
    expect(pageState.activeFolder).toBeNull();
    expect(pageState.filters).toEqual({
      baseModel: ['Flux.1 D'],
      tags: { anime: 'include' },
    });
    expect(filterManager.applyTemporaryBaseModelFilter).toHaveBeenCalledWith(['Flux.1 D']);
    expect({ ...localStorage }).toEqual(storedState);
  });

  it('opens a nested folder without changing the saved base model filter or preferences', () => {
    localStorage.setItem('lora_manager_loras_activeFolder', '"Z-Image Turbo"');
    localStorage.setItem('lora_manager_loras_filters', JSON.stringify({
      baseModel: ['Pony'],
      tags: { anime: 'include' },
    }));
    const storedState = { ...localStorage };
    const pageState = createPageState();
    const filterManager = { applyTemporaryBaseModelFilter: vi.fn() };

    const result = applyTemporaryLoraLaunch({
      search: '?folder=Styles%2FCharacters%2FAnime',
      pageState,
      filterManager,
    });

    expect(result).toEqual({
      baseModels: [],
      folder: 'Styles/Characters/Anime',
      libraryWide: false,
    });
    expect(pageState.activeFolder).toBe('Styles/Characters/Anime');
    expect(pageState.filters.baseModel).toEqual(['Pony']);
    expect(filterManager.applyTemporaryBaseModelFilter).not.toHaveBeenCalled();
    expect({ ...localStorage }).toEqual(storedState);
  });

  it('combines a nested folder with a temporary base model filter', () => {
    const pageState = createPageState();
    const filterManager = { applyTemporaryBaseModelFilter: vi.fn() };

    const result = applyTemporaryLoraLaunch({
      search: '?base_model=Flux.1%20D&folder=Styles%2FCharacters%2FAnime',
      pageState,
      filterManager,
    });

    expect(result).toEqual({
      baseModels: ['Flux.1 D'],
      folder: 'Styles/Characters/Anime',
      libraryWide: false,
    });
    expect(pageState.activeFolder).toBe('Styles/Characters/Anime');
    expect(filterManager.applyTemporaryBaseModelFilter).toHaveBeenCalledWith(['Flux.1 D']);
  });

  it('supports an explicit library root folder', () => {
    const pageState = createPageState();

    const result = applyTemporaryLoraLaunch({
      search: '?folder=',
      pageState,
      filterManager: null,
    });

    expect(result).toEqual({ baseModels: [], folder: '', libraryWide: false });
    expect(pageState.activeFolder).toBe('');
    expect(pageState.filters.baseModel).toEqual(['Pony']);
  });

  it('updates page state directly when the filter manager is unavailable', () => {
    const pageState = createPageState();

    applyTemporaryLoraLaunch({
      search: '?base_model=Illustrious',
      pageState,
      filterManager: null,
    });

    expect(pageState.filters.baseModel).toEqual(['Illustrious']);
    expect(pageState.filters.tags).toEqual({ anime: 'include' });
  });
});
