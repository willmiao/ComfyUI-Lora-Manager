import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { defineComponent } from 'vue'
import { Download, Link2 } from '@lucide/vue'
import AppConfirmDialog from '@/components/AppConfirmDialog.vue'
import RecipeRematchSummaryDialog from '@/features/recipes/components/RecipeRematchSummaryDialog.vue'
import { useRecipeActions } from '@/features/recipes/useRecipeActions'
import { resetRecipeMissingBatchState } from '@/features/recipes/recipeBatchDownloadState'
import { resetI18n } from '../components/fixtures'
import type { RecipeSummary } from '@/features/recipes/recipeTypes'

const apiMocks = vi.hoisted(() => ({
  restoreRematchMatch: vi.fn(),
  markLoraHashInvalid: vi.fn(),
}))

const dlMocks = vi.hoisted(() => ({
  runBatchDownloadJobs: vi.fn(),
}))

const clipboardMocks = vi.hoisted(() => ({
  copyText: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/features/recipes/recipeApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/recipes/recipeApi')>()),
  restoreRematchMatch: (...args: unknown[]) => apiMocks.restoreRematchMatch(...args),
  markLoraHashInvalid: (...args: unknown[]) => apiMocks.markLoraHashInvalid(...args),
}))

vi.mock('@/features/download/useDownloadController', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/download/useDownloadController')>()),
  runBatchDownloadJobs: (...args: unknown[]) => dlMocks.runBatchDownloadJobs(...args),
}))

vi.mock('@/lib/clipboard', () => clipboardMocks)

let wrappers: Array<{ unmount: () => void }> = []

beforeEach(() => {
  resetI18n()
  setActivePinia(createPinia())
  localStorage.clear()
  document.body.innerHTML = ''
  resetRecipeMissingBatchState()
  for (const fn of [...Object.values(apiMocks), ...Object.values(dlMocks), clipboardMocks.copyText]) {
    (fn as ReturnType<typeof vi.fn>).mockReset()
  }
  apiMocks.restoreRematchMatch.mockResolvedValue(undefined)
  apiMocks.markLoraHashInvalid.mockResolvedValue(undefined)
  clipboardMocks.copyText.mockResolvedValue(undefined)
})

afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
  document.body.innerHTML = ''
})

describe('AppConfirmDialog shared shell', () => {
  it('renders title/body/slot, emits confirm/cancel and blocks cancel while busy', async () => {
    const w = mount(AppConfirmDialog, {
      props: { open: true, title: 'Confirm title', body: 'Body copy', confirmLabel: 'Run', testIdPrefix: 'custom-confirm', icon: Link2 },
      slots: { default: '<div data-testid="custom-slot-content">extra</div>' },
      attachTo: document.body,
    })
    wrappers.push(w)
    await flushPromises()

    expect(document.body.querySelector('[data-testid="custom-confirm-dialog"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="custom-slot-content"]')).not.toBeNull()
    expect(document.querySelector<HTMLElement>('[data-testid="custom-confirm-dialog"]')?.classList.contains('bg-surface')).toBe(true)

    document.body.querySelector<HTMLElement>('[data-testid="custom-confirm-accept"]')!.click()
    expect(w.emitted('confirm')).toHaveLength(1)

    await w.setProps({ busy: true })
    document.body.querySelector<HTMLElement>('[data-testid="custom-confirm-cancel"]')!.click()
    expect(w.emitted('cancel')).toBeFalsy()

    await w.setProps({ busy: false })
    document.body.querySelector<HTMLElement>('[data-testid="custom-confirm-cancel"]')!.click()
    expect(w.emitted('cancel')).toHaveLength(1)
  })
})

describe('RecipeRematchSummaryDialog (built on shared BatchSummaryDialog)', () => {
  it('renders summary counters, supports L4 undo and copy report', async () => {
    const w = mount(RecipeRematchSummaryDialog, {
      props: {
        open: true,
        summary: {
          scope: 'bulk',
          total: 2,
          matchedRecipes: 1,
          matchedEntries: 3,
          unresolvedRecipes: 1,
          unresolvedEntries: 1,
          skipped: 0,
          errors: 0,
          l4Matches: [{ recipe_id: 'r1', type: 'lora', entry: 'Foo', file_name: 'foo.safetensors', lora_index: 1 }],
        },
      },
      attachTo: document.body,
    })
    wrappers.push(w)
    await flushPromises()

    expect(document.body.querySelector('[data-testid="recipe-rematch-stat-matched"]')?.textContent).toBe('3')
    expect(document.body.querySelector('[data-testid="recipe-rematch-stat-review"]')?.textContent).toBe('1')
    expect(document.body.querySelector('[data-testid="recipe-rematch-stat-unresolved"]')?.textContent).toBe('1')

    await document.body.querySelector<HTMLElement>('[data-testid="recipe-rematch-undo-0"]')!.click()
    await flushPromises()
    expect(apiMocks.restoreRematchMatch).toHaveBeenCalledWith({
      recipe_id: 'r1',
      type: 'lora',
      entry: 'Foo',
      file_name: 'foo.safetensors',
      lora_index: 1,
    })
    const undoBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="recipe-rematch-undo-0"]')!
    expect(undoBtn.disabled).toBe(true)
    expect(w.emitted('undone')).toHaveLength(1)

    await document.body.querySelector<HTMLElement>('[data-testid="recipe-rematch-copy-report"]')!.click()
    await flushPromises()
    expect(clipboardMocks.copyText).toHaveBeenCalledTimes(1)
    expect(clipboardMocks.copyText.mock.calls[0]![0]).toContain('[undone]')
  })
})

describe('AppConfirmDialog download confirm variant', () => {
  it('renders download icon and non-danger accent accept button', async () => {
    const w = mount(AppConfirmDialog, {
      props: { open: true, title: 'Download Missing LoRAs', body: 'Found 2', confirmLabel: 'Download 2 LoRA(s)', icon: Download, testIdPrefix: 'dl-confirm' },
      attachTo: document.body,
    })
    wrappers.push(w)
    await flushPromises()
    const accept = document.body.querySelector<HTMLElement>('[data-testid="dl-confirm-accept"]')!
    expect(accept.classList.contains('bg-accent')).toBe(true)
    expect(accept.classList.contains('bg-danger-solid')).toBe(false)
  })
})

describe('useRecipeActions.openDownloadMissingForRecipes', () => {
  it('dedupes jobs across recipes and marks unresolvable hashes on the owning recipe/index', async () => {
    dlMocks.runBatchDownloadJobs.mockImplementation(
      async (jobs: Array<{ key: string }>) => ({
        succeeded: 0,
        failed: jobs.length,
        skipped: 0,
        cancelled: 0,
        results: jobs.map((j) => ({ key: j.key, ok: false, skipped: false, cancelled: false, error: 'Model not found on Civitai' })),
      }),
    )

    let actions!: ReturnType<typeof useRecipeActions>
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const pinia = createPinia()
    const Harness = defineComponent({
      setup() {
        actions = useRecipeActions()
        return () => null
      },
    })
    const w = mount(Harness, { global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] } })
    wrappers.push(w)

    const r1 = {
      id: 'recipe-one',
      loras: [
        { name: 'Shared', modelVersionId: 101, inLibrary: false },
        { name: 'OtherOne', modelVersionId: 303, inLibrary: false },
      ],
    } as unknown as RecipeSummary
    const r2 = {
      id: 'recipe-two',
      loras: [
        { name: 'Shared again', modelVersionId: 101, inLibrary: false },
        { name: 'UniqueTwo', modelVersionId: 202, inLibrary: false },
      ],
    } as unknown as RecipeSummary

    await actions.openDownloadMissingForRecipes([r1, r2])
    await flushPromises()

    const jobs = dlMocks.runBatchDownloadJobs.mock.calls[0]![0] as Array<{ key: string }>
    expect(jobs.length).toBe(3)

    expect(apiMocks.markLoraHashInvalid).toHaveBeenCalledWith('recipe-one', 0)
    expect(apiMocks.markLoraHashInvalid).toHaveBeenCalledWith('recipe-two', 1)
    expect(apiMocks.markLoraHashInvalid).toHaveBeenCalledWith('recipe-one', 1)
    expect(apiMocks.markLoraHashInvalid).not.toHaveBeenCalledWith('recipe-two', 0)
  })
})
