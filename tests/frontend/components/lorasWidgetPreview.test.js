import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { API_MODULE, fetchApiMock } = vi.hoisted(() => ({
  API_MODULE: new URL('../../../scripts/api.js', import.meta.url).pathname,
  fetchApiMock: vi.fn(),
}));

vi.mock(API_MODULE, () => ({
  api: { fetchApi: fetchApiMock },
}));

import {
  clearLoraPreviewCache,
  LoraThumbnailLoader,
} from '../../../web/comfyui/loras_widget_preview.js';

const originalObserver = globalThis.IntersectionObserver;
const flush = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
};

const previewResponse = (name) => ({
  ok: true,
  json: async () => ({ success: true, preview_url: `/previews/${name}.png` }),
});

describe('LoraThumbnailLoader', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    fetchApiMock.mockReset();
    clearLoraPreviewCache();
    delete globalThis.IntersectionObserver;
  });

  afterEach(() => {
    if (originalObserver) globalThis.IntersectionObserver = originalObserver;
    else delete globalThis.IntersectionObserver;
  });

  it('deduplicates concurrent and later requests for the same LoRA', async () => {
    fetchApiMock.mockImplementation(async () => previewResponse('one'));
    const container = document.createElement('div');
    const loader = new LoraThumbnailLoader(container);
    const first = document.createElement('div');
    const second = document.createElement('div');

    loader.attach(first, 'one');
    loader.attach(second, 'one');
    await flush();
    loader.reset();
    loader.attach(document.createElement('div'), 'one');
    await flush();

    expect(fetchApiMock).toHaveBeenCalledTimes(1);
    expect(first.querySelector('img')?.getAttribute('src')).toBe('/previews/one.png');
    expect(second.querySelector('img')?.getAttribute('src')).toBe('/previews/one.png');
  });

  it('defers the preview request until an observed card becomes visible', async () => {
    fetchApiMock.mockImplementation(async () => previewResponse('one'));
    let observerCallback;
    const observe = vi.fn();
    const unobserve = vi.fn();
    const disconnect = vi.fn();
    globalThis.IntersectionObserver = class {
      constructor(callback) {
        observerCallback = callback;
      }
      observe = observe;
      unobserve = unobserve;
      disconnect = disconnect;
    };

    const container = document.createElement('div');
    const element = document.createElement('div');
    const loader = new LoraThumbnailLoader(container);
    loader.attach(element, 'one');

    expect(observe).toHaveBeenCalledWith(element);
    expect(fetchApiMock).not.toHaveBeenCalled();
    observerCallback([{ target: element, isIntersecting: false }]);
    expect(fetchApiMock).not.toHaveBeenCalled();

    observerCallback([{ target: element, isIntersecting: true }]);
    await flush();
    expect(unobserve).toHaveBeenCalledWith(element);
    expect(fetchApiMock).toHaveBeenCalledTimes(1);
    expect(element.querySelector('img')).not.toBeNull();
  });

  it('limits concurrent requests and ignores stale cards after a rebuild', async () => {
    const pending = [];
    fetchApiMock.mockImplementation((url) => new Promise((resolve) => {
      const name = new URLSearchParams(url.split('?')[1]).get('name');
      pending.push({ name, resolve });
    }));
    const container = document.createElement('div');
    const loader = new LoraThumbnailLoader(container);
    const cards = Array.from({ length: 6 }, (_, index) => {
      const element = document.createElement('div');
      loader.attach(element, `lora_${index}`);
      return element;
    });

    expect(fetchApiMock).toHaveBeenCalledTimes(4);
    pending[0].resolve(previewResponse(pending[0].name));
    await flush();
    expect(fetchApiMock).toHaveBeenCalledTimes(5);
    expect(cards[0].querySelector('img')).not.toBeNull();

    loader.cleanup();
    for (const request of pending.slice(1)) {
      request.resolve(previewResponse(request.name));
    }
    await flush();
    expect(cards.slice(1).every((card) => card.querySelector('img') === null)).toBe(true);
  });
});
