import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'
import { createModelApi } from '@/api/modelApi'
import { getModelLibraryProfile } from '@/features/library/modelLibraryProfile'
import { buildBulkMenuItems } from '@/features/library/bulkActions'
import { buildFolderMenuItems } from '@/features/library/folderActions'
import { buildCardMenuItems } from '@/features/library/modelActions'
import ModelContextMenu from '@/features/library/components/ModelContextMenu.vue'
import { recipeToLoraModel } from '@/api/recipeModelApi'
import BatchSummaryDialog from '@/components/BatchSummaryDialog.vue'
import type { RecipeSummary } from '@/features/recipes/recipeTypes'

const httpMocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }))
vi.mock('@/api/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/http')>()),
  http: httpMocks,
}))

beforeEach(() => {
  setActivePinia(createPinia())
  setI18nMessagesForTests('en', enCatalog)
  document.body.innerHTML = ''
  httpMocks.post.mockReset()
})

describe('P0 profile capabilities and menu filtering', () => {
  it('matches backend/legacy capability boundaries per library', () => {
    expect(getModelLibraryProfile('loras').supportsFilenameTemplate).toBe(true)
    expect(getModelLibraryProfile('checkpoints').supportsFilenameTemplate).toBe(true)
    expect(getModelLibraryProfile('embeddings').supportsFilenameTemplate).toBe(true)
    for (const prefix of ['other', 'workflows', 'wildcards', 'recipes']) {
      expect(getModelLibraryProfile(prefix).supportsFilenameTemplate).toBe(false)
    }
    expect(getModelLibraryProfile('workflows').supportsExamples).toBe(false)
    expect(getModelLibraryProfile('wildcards').supportsExamples).toBe(false)
    expect(getModelLibraryProfile('other').supportsExamples).toBe(true)
    expect(getModelLibraryProfile('workflows').supportsExclude).toBe(false)
    expect(getModelLibraryProfile('recipes').supportsExclude).toBe(false)
    expect(getModelLibraryProfile('wildcards').supportsExclude).toBe(true)
  })

  it('hides examples and filename-template items in bulk and folder menus when unsupported', () => {
    const ids = (items: Array<{ id: string }>) => items.map((i) => i.id)
    const workflowBulk = ids(buildBulkMenuItems({
      count: 2, standalone: false, supportsExamples: false, supportsFilenameTemplate: false,
    }))
    expect(workflowBulk).not.toContain('bulk-examples')
    expect(workflowBulk).not.toContain('bulk-apply-template')
    expect(workflowBulk).toContain('bulk-auto-organize')
    expect(workflowBulk).toContain('bulk-move')

    // Defaults keep existing model menu items unchanged.
    const loraBulk = ids(buildBulkMenuItems({ count: 2, standalone: false }))
    expect(loraBulk).toContain('bulk-examples')
    expect(loraBulk).toContain('bulk-apply-template')

    const workflowFolder = ids(buildFolderMenuItems({ folderRel: 'sub', supportsFilenameTemplate: false }))
    expect(workflowFolder).not.toContain('apply-template')
    expect(workflowFolder).toContain('folder-rename')
    expect(ids(buildFolderMenuItems({ folderRel: 'sub' }))).toContain('apply-template')
  })

  it('hides exclude on workflow card menus and keeps model labels localized per kind', () => {
    const base = { favorite: false, sourceLabel: null, hasHash: true, standalone: false, excluded: false }
    const wfItems = buildCardMenuItems({ ...base, libraryKind: 'workflows' })
    expect(wfItems.some((i) => i.id === 'exclude')).toBe(false)
    expect(wfItems.find((i) => i.id === 'move-model')?.labelKey).toBe('workflows.contextMenu.moveWorkflow')
    expect(wfItems.find((i) => i.id === 'delete')?.labelKey).toBe('workflows.contextMenu.deleteWorkflow')

    const wcItems = buildCardMenuItems({ ...base, libraryKind: 'wildcards' })
    expect(wcItems.some((i) => i.id === 'exclude')).toBe(true)
  })
})

describe('P0 recipeModelApi.moveModelsBulk result contract', () => {
  it('maps backend per-recipe results onto frontend recipe-id keys (including failed items)', async () => {
    httpMocks.post.mockResolvedValueOnce({
      success: true,
      success_count: 1,
      failure_count: 1,
      results: [
        { recipe_id: 'rec-a', original_file_path: '/abs/a.png', new_file_path: '/target/a.png', success: true, message: 'ok' },
        { recipe_id: 'rec-b', original_file_path: null, new_file_path: null, success: false, message: 'locked file' },
      ],
    })
    const summary = await createModelApi('recipes').moveModelsBulk(['rec-a', 'rec-b'], '/target', false)
    expect(summary.success_count).toBe(1)
    expect(summary.failure_count).toBe(1)
    expect(summary.results).toHaveLength(2)
    expect(summary.results.map((r) => r.original_file_path)).toEqual(['rec-a', 'rec-b'])
    const failed = summary.results.filter((r) => !r.success)
    expect(failed).toEqual([
      { original_file_path: 'rec-b', new_file_path: 'rec-b', success: false, message: 'locked file' },
    ])
    expect(httpMocks.post).toHaveBeenCalledWith('/api/lm/recipes/move-bulk', {
      body: { recipe_ids: ['rec-a', 'rec-b'], target_path: '/target' },
    })
  })
})

describe('P0 RecipeContextMenu and shared dialog polish', () => {
  const recipe = {
    id: 'r1',
    title: 'Demo',
    loras: [{ name: 'L1', inLibrary: true, strength: 1 }],
  } as unknown as RecipeSummary

  it('disables send submenu in standalone and labels view action as recipe details', async () => {
    const w = mount(ModelContextMenu, {
      props: {
        open: true,
        x: 10,
        y: 10,
        model: recipeToLoraModel(recipe),
        favorite: false,
        libraryKind: 'recipes',
        menuTestId: 'recipe-context-menu',
        standalone: true,
      },
      attachTo: document.body,
    })
    await flushPromises()
    await nextTick()

    expect(document.body.querySelector('[data-testid="recipe-context-menu"]')).toBeTruthy()
    const viewBtn = document.body.querySelector<HTMLElement>('[data-testid="recipe-menu-view-recipe"]')!
    expect(viewBtn).toBeTruthy()
    expect(viewBtn.textContent).toContain('View recipe details')
    expect(document.body.textContent).not.toContain('View all LoRAs')

    // Parent send item has submenu; AppContextMenu renders its label inside a trigger row.
    const sendRow = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((el) =>
      el.textContent?.includes('Send to workflow') || el.textContent?.includes('Send to Workflow'),
    )
    expect(sendRow).toBeTruthy()
    expect(sendRow!.getAttribute('aria-disabled')).toBe('true')
    w.unmount()
  })

  it('BatchSummaryDialog Tab focus cycle includes anchor links', async () => {
    const w = mount(BatchSummaryDialog, {
      props: { open: true, title: 'Summary', testIdPrefix: 'sum-link-test' },
      slots: { default: '<a href="#row-1" id="sum-link-test-anchor">Link</a>' },
      attachTo: document.body,
    })
    await flushPromises()
    await nextTick()

    const xBtn = document.querySelector<HTMLElement>('[data-testid="sum-link-test-x"]')!
    xBtn.focus()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    const link = document.getElementById('sum-link-test-anchor')
    expect(document.activeElement).toBe(link)
    w.unmount()
  })
})
