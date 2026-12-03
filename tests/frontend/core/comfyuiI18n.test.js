import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  __resetI18nForTest,
  applyDirection,
  getLocale,
  initI18n,
  isRTL,
  onLocaleChange,
  t
} from '../../../web/comfyui/i18n.js';

const CATALOG = {
  zh: {
    loraManager: {
      greeting: '你好 {name}',
      nested: { key: '嵌套文案' },
      todo: '[TODO: Translate] not translated yet'
    }
  },
  'zh-TW': {
    loraManager: { greeting: '你好 {name}（繁體）' }
  }
};

function mockFetch(payload, { ok = true } = {}) {
  const fetchMock = vi.fn(async () => ({
    ok,
    status: ok ? 200 : 404,
    json: async () => payload
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('comfyui i18n', () => {
  beforeEach(() => {
    __resetI18nForTest();
    document.documentElement.lang = '';
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    __resetI18nForTest();
    vi.unstubAllGlobals();
  });

  it('returns the English fallback without loading anything for en', async () => {
    const fetchMock = mockFetch(CATALOG);
    await initI18n();

    expect(getLocale()).toBe('en');
    expect(t('greeting', 'Hello {name}', { name: 'Ada' })).toBe('Hello Ada');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads the loraManager namespace from /api/i18n', async () => {
    mockFetch(CATALOG);
    document.documentElement.lang = 'zh';
    await initI18n();

    expect(getLocale()).toBe('zh');
    expect(t('greeting', 'Hello {name}', { name: 'Ada' })).toBe('你好 Ada');
    expect(t('nested.key', 'Nested')).toBe('嵌套文案');
  });

  it('renders [TODO: Translate] placeholders as-is, like the web UI', async () => {
    mockFetch(CATALOG);
    document.documentElement.lang = 'zh';
    await initI18n();

    expect(t('todo', 'Fallback')).toBe('[TODO: Translate] not translated yet');
    expect(t('absent', 'Fallback')).toBe('Fallback');
    expect(t('absent', 'Fallback {n}', { n: 2 })).toBe('Fallback 2');
  });

  it('maps zh-CN to the zh catalog and keeps zh-TW exact', async () => {
    mockFetch(CATALOG);
    document.documentElement.lang = 'zh-CN';
    await initI18n();
    expect(getLocale()).toBe('zh');
    expect(t('greeting', 'Hello {name}', { name: 'A' })).toBe('你好 A');

    __resetI18nForTest();
    document.documentElement.lang = 'zh-TW';
    await initI18n();
    expect(getLocale()).toBe('zh-TW');
    expect(t('greeting', 'Hello {name}', { name: 'A' })).toBe('你好 A（繁體）');
  });

  it('follows runtime language switches through <html lang>', async () => {
    mockFetch(CATALOG);
    document.documentElement.lang = 'en';
    await initI18n();

    const seen = [];
    const unsubscribe = onLocaleChange((locale) => seen.push(locale));

    document.documentElement.lang = 'zh';
    await vi.waitFor(() => expect(seen).toContain('zh'));
    expect(t('greeting', 'Hello {name}', { name: 'A' })).toBe('你好 A');

    unsubscribe();
    document.documentElement.lang = 'zh-TW';
    await vi.waitFor(() => expect(t('greeting', 'Hello {name}', { name: 'A' })).toBe('你好 A（繁體）'));
    expect(seen).not.toContain('zh-TW');
  });

  it('degrades to English when the endpoint fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down');
    }));
    document.documentElement.lang = 'zh';
    await initI18n();

    expect(t('greeting', 'Hello {name}', { name: 'Ada' })).toBe('Hello Ada');
  });

  it('flags right-to-left languages and applies direction to its own root', () => {
    expect(isRTL('he')).toBe(true);
    expect(isRTL('ar-SA')).toBe(true);
    expect(isRTL('zh-TW')).toBe(false);

    const element = document.createElement('div');
    applyDirection(element, 'he');
    expect(element.getAttribute('dir')).toBe('rtl');
    expect(element.getAttribute('lang')).toBe('he');
  });
});
