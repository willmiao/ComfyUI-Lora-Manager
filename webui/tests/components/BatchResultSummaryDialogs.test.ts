import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import RecipeImportSummaryDialog from '@/features/recipes/components/RecipeImportSummaryDialog.vue'
import { importSummaryState } from '@/features/recipes/recipeImportState'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'
import type { RecipeImportSummary } from '@/features/recipes/recipeTypes'

const summaryFixture = {
  total: 4,
  succeeded: 1,
  failed: 2,
  skipped: 1,
  cancelled: 0,
  results: [
    { key: 'a', label: 'Alpha', ok: true, sourceUrl: 'https://civitai.com/images/1' },
    { key: 'b', label: 'Beta', ok: false, error: 'HTTP 500', sourceUrl: 'https://civitai.com/images/2', retryJob: { source: 'url', url: 'https://civitai.com/images/2' } },
    { key: 'c', label: 'Gamma', ok: false, error: 'Missing metadata', sourceUrl: 'https://civitai.com/images/3', retryJob: { source: 'url', url: 'https://civitai.com/images/3' } },
    { key: 'd', label: 'Delta', ok: false, skipped: true },
  ],
} as unknown as RecipeImportSummary

describe('RecipeImportSummaryDialog on shared BatchSummaryDialog', () => {
  let unmount: (() => void) | null = null

  beforeEach(() => {
    setActivePinia(createPinia())
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    document.body.innerHTML = ''
    importSummaryState.close()
    importSummaryState.summary = null
  })

  afterEach(() => {
    unmount?.()
    unmount = null
    importSummaryState.close()
    document.body.innerHTML = ''
  })

  it('renders counts and failed rows via BatchSummaryDialog with source links, copy and Esc handling', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    const w = mount(RecipeImportSummaryDialog, {
      attachTo: document.body,
      global: { plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]] },
    })
    unmount = () => w.unmount()
    importSummaryState.openSummary(summaryFixture)
    await flushPromises()

    const dialog = document.querySelector('[data-testid="import-summary-dialog"]')!
    expect(dialog).toBeTruthy()
    expect(document.querySelector('[data-testid="import-summary-failed"]')?.textContent?.trim()).toBe('2 failed')
    expect(document.querySelectorAll('[data-testid="import-summary-item"]')).toHaveLength(2)
    expect(document.querySelector('[data-testid="import-summary-close"]')).toBeTruthy()

    // Tab focus cycle includes source links in the list.
    const link = document.querySelector<HTMLElement>('[data-testid="import-summary-source-link"]')!
    link.focus()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).not.toBe(link)

    ;(document.querySelector('[data-testid="import-summary-copy"]') as HTMLButtonElement).click()
    await flushPromises()
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(String(writeText.mock.calls[0]![0])).toContain('Beta — HTTP 500')
    expect(String(writeText.mock.calls[0]![0])).not.toContain('Alpha —')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(importSummaryState.open).toBe(false)
    expect(document.querySelector('[data-testid="import-summary-dialog"]')).toBeNull()
  })
})
