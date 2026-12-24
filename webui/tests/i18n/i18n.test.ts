import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  i18nState,
  loadI18n,
  normalizeLocale,
  setI18nMessagesForTests,
  stripTodoPlaceholders,
  t,
} from '@/i18n'
import { createRuntimeAdapter } from '@/runtime/adapter'

function resetI18n(): void {
  i18nState.locale = 'en'
  i18nState.messages = {}
  i18nState.fallback = {}
  i18nState.loaded = false
  i18nState.loadError = null
}

afterEach(resetI18n)

describe('locale helpers', () => {
  it('normalizes aliases and rejects unsupported locales', () => {
    expect(normalizeLocale('zh')).toBe('zh-CN')
    expect(normalizeLocale('zh-CN')).toBe('zh-CN')
    expect(normalizeLocale('fr')).toBe('fr')
    expect(normalizeLocale('xx')).toBe('en')
    expect(normalizeLocale(null)).toBe('en')
  })

  it('strips TODO placeholders recursively', () => {
    expect(
      stripTodoPlaceholders({
        a: '[TODO: Translate] Hello',
        b: ['[TODO: Translate] One', 'Two'],
        c: { d: '[TODO: Translate] Nested', e: 3 },
      }),
    ).toEqual({ a: 'Hello', b: ['One', 'Two'], c: { d: 'Nested', e: 3 } })
  })

  it('keeps webui locale keys free of embedded-dot segment names', () => {
    const catalog = JSON.parse(
      readFileSync(resolve(process.cwd(), '../locales/en.json'), 'utf-8'),
    ) as { webui: Record<string, unknown> }
    const dotted: string[] = []
    const walk = (node: Record<string, unknown>, prefix: string): void => {
      for (const [segment, value] of Object.entries(node)) {
        const key = `${prefix}.${segment}`
        if (segment.includes('.')) dotted.push(key)
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          walk(value as Record<string, unknown>, key)
        }
      }
    }
    walk(catalog.webui, 'webui')
    expect(dotted).toEqual([])
  })
})

describe('t', () => {
  beforeEach(() => {
    setI18nMessagesForTests('en', {
      header: { navigation: { loras: 'LoRAs' }, greeting: 'Hello {name}' },
    })
  })

  it('resolves nested keys and interpolates named parameters', () => {
    expect(t('header.navigation.loras')).toBe('LoRAs')
    expect(t('header.greeting', { name: 'Miao' })).toBe('Hello Miao')
    expect(t('header.greeting', {})).toBe('Hello {name}')
  })

  it('interpolates both {{param}} and {param} placeholders and leaves unknown ones intact', () => {
    setI18nMessagesForTests('zh-CN', {
      uiHelpers: {
        exampleImages: {
          copiedPath: '路径已复制到剪贴板：{{path}}',
          single: '{path} copied ({extra})',
        },
      },
    })
    expect(t('uiHelpers.exampleImages.copiedPath', { path: '/loras/a' })).toBe('路径已复制到剪贴板：/loras/a')
    expect(t('uiHelpers.exampleImages.copiedPath', {})).toBe('路径已复制到剪贴板：{{path}}')
    expect(t('uiHelpers.exampleImages.single', { path: '/a' })).toBe('/a copied ({extra})')
  })

  it('falls back to English, then the supplied fallback, then the key', () => {
    setI18nMessagesForTests('zh-CN', { header: { navigation: { loras: 'LoRA 模型' } } }, {
      header: { navigation: { loras: 'LoRAs', recipes: 'Recipes' } },
    })
    expect(t('header.navigation.loras')).toBe('LoRA 模型')
    expect(t('header.navigation.recipes')).toBe('Recipes')
    expect(t('webui.missing', {}, 'English fallback')).toBe('English fallback')
    expect(t('webui.missing')).toBe('webui.missing')
  })
})

describe('loadI18n', () => {
  const adapter = createRuntimeAdapter({
    pathname: '/comfyui/loras',
    href: 'http://example.test/comfyui/loras',
    isDev: false,
  })

  function mockFetch(locales: Record<string, unknown>) {
    return vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const locale = Object.keys(locales).find((key) => url.endsWith(`/locales/${key}.json`))
      if (!locale) return { ok: false, status: 404, json: async () => ({}) } as Response
      return { ok: true, status: 200, json: async () => locales[locale] } as Response
    }) as unknown as typeof fetch
  }

  it('loads the chosen locale with English fallback and strips TODO markers', async () => {
    const fetchMock = mockFetch({
      en: { header: { navigation: { loras: 'LoRAs' }, x: '[TODO: Translate] English' } },
      'zh-CN': { header: { navigation: { loras: 'LoRA 模型' } } },
    })
    await loadI18n('zh-CN', adapter, fetchMock)
    expect(fetchMock).toHaveBeenCalledWith('/comfyui/locales/zh-CN.json', { cache: 'no-cache' })
    expect(i18nState.locale).toBe('zh-CN')
    expect(i18nState.loaded).toBe(true)
    expect(t('header.navigation.loras')).toBe('LoRA 模型')
    expect(t('header.x')).toBe('English')
    expect(document.documentElement.lang).toBe('zh-CN')
  })

  it('falls back to English when the chosen locale is missing', async () => {
    const fetchMock = mockFetch({ en: { a: 'A' } })
    await loadI18n('fr', adapter, fetchMock)
    expect(i18nState.locale).toBe('en')
    expect(i18nState.loaded).toBe(true)
    expect(t('a')).toBe('A')
    expect(i18nState.loadError).toBeTruthy()
  })

  it('degrades to key/fallback rendering when even English cannot load', async () => {
    const fetchMock = mockFetch({})
    await loadI18n('en', adapter, fetchMock)
    expect(i18nState.loaded).toBe(false)
    expect(t('a', {}, 'Fallback')).toBe('Fallback')
    expect(i18nState.loadError).toBeTruthy()
  })
})
