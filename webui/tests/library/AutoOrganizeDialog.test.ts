import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import AutoOrganizeDialog, { summaryCounts } from '@/features/library/components/AutoOrganizeDialog.vue'
import { autoOrganizeLoras, type AutoOrganizeResultDto } from '@/api/lora'
import { copyText } from '@/lib/clipboard'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { setI18nMessagesForTests } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import enCatalog from '../../../locales/en.json'

vi.mock('@/api/lora', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...actual,
    autoOrganizeLoras: vi.fn(),
  }
})

vi.mock('@/lib/clipboard', () => ({
  copyText: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/wsProgress', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/wsProgress')>()
  return {
    ...actual,
    openDownloadProgressSocket: vi.fn().mockReturnValue({ close: vi.fn() }),
  }
})

const mockAutoOrganize = vi.mocked(autoOrganizeLoras)
const mockCopyText = vi.mocked(copyText)
const mockOpenSocket = vi.mocked(openDownloadProgressSocket)

let wrappers: VueWrapper[] = []
let pinia: Pinia
let queryClient: QueryClient

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountDialog(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(AutoOrganizeDialog, {
    attachTo: document.body,
    props: { open: true, ...props },
    global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
  })
  wrappers.push(wrapper)
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

function maybeQ(testId: string): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
}

function qAll(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

function backendPreview(overrides: Partial<AutoOrganizeResultDto> = {}): AutoOrganizeResultDto {
  return {
    success: true,
    status: 'success',
    dry_run: true,
    summary: { total: 5, success: 2, skipped: 2, failures: 1 },
    planned_moves: [
      { model: 'Alpha', from: '/root/loras/a.safetensors', to: '/root/loras/SDXL/a.safetensors' },
      { model: 'Beta', from: '/root/loras/b.safetensors', to: '/root/loras/Illustrious/b.safetensors' },
    ],
    results: [
      {
        model: 'Gamma',
        success: false,
        status: 'issue',
        reason: 'target_exists',
        message: 'Target file already exists: /root/loras/SDXL/g.safetensors',
      },
      {
        model: 'Delta',
        success: false,
        status: 'skipped',
        reason: 'already_organized',
        message: 'Already in the correct location',
      },
    ],
    ...overrides,
  }
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  pinia = createPinia()
  queryClient = new QueryClient()
  mockAutoOrganize.mockReset()
  mockAutoOrganize.mockResolvedValue(backendPreview())
  mockCopyText.mockClear()
  mockCopyText.mockResolvedValue(undefined)
  mockOpenSocket.mockClear()
  mockOpenSocket.mockReturnValue({ close: vi.fn() })
  useToastStore(pinia).clearAll()
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  wrappers = []
  useToastStore(pinia).clearAll()
  queryClient.clear()
  document.body.innerHTML = ''
})

describe('summaryCounts helper', () => {
  it('reads canonical summary.* counters from backend DTO', () => {
    expect(summaryCounts(backendPreview())).toEqual({ total: 5, moved: 2, skipped: 2, failures: 1 })
  })

  it('falls back to legacy top-level counters when summary is absent', () => {
    expect(summaryCounts({ total: 4, success_count: 2, skipped_count: 1, failure_count: 1 })).toEqual({
      total: 4, moved: 2, skipped: 1, failures: 1,
    })
    expect(summaryCounts(null)).toEqual({ total: 0, moved: 0, skipped: 0, failures: 0 })
  })
})

describe('AutoOrganizeDialog', () => {
  it('auto-runs dry-run on open, renders tabs with counts and NO notice banner, stat cards, or Exclusions step', async () => {
    const wrapper = mountDialog()
    await settle()

    expect(mockAutoOrganize).toHaveBeenCalledTimes(1)
    expect(mockAutoOrganize).toHaveBeenCalledWith({
      dryRun: true, filePaths: undefined, exclusionPatterns: undefined,
    })

    expect(q('auto-organize-dialog').getAttribute('role')).toBe('dialog')
    expect(q('auto-organize-dialog').classList.contains('w-[min(920px,calc(100vw-32px))]')).toBe(true)
    expect(q('auto-organize-dialog').textContent).not.toContain('DRY RUN')
    expect(q('auto-organize-dialog').textContent).toContain('Preview Auto-Organize')
    expect(q('auto-organize-scope').textContent?.trim()).toBe('All models')
    expect(q('auto-organize-scope').textContent).not.toContain('Scope:')
    expect(q('auto-organize-dialog').textContent).not.toContain('Preview only')
    expect(q('auto-organize-dialog').textContent).not.toContain('/api/')
    expect(maybeQ('auto-organize-exclusions')).toBeNull()
    expect(document.querySelector('#auto-organize-exclusions-input')).toBeNull()
    expect(maybeQ('auto-organize-global-exclusions')).toBeNull()

    expect(maybeQ('auto-organize-notice')).toBeNull()
    expect(maybeQ('auto-organize-footer-note')).toBeNull()
    expect(q('auto-organize-tab-issues').querySelector('span.text-amber')?.textContent).toBe('1')

    expect(q('auto-organize-tab-moves').textContent).toContain('Moves (2)')
    expect(q('auto-organize-tab-skipped').textContent).toContain('Skipped (1)')
    expect(q('auto-organize-tab-issues').textContent).toContain('Issues (1)')

    expect(qAll('auto-organize-move-row')).toHaveLength(2)
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('Alpha')
    expect(q('auto-organize-move-row').textContent).toContain('a')
    expect(q('auto-organize-move-row').textContent).not.toContain('.safetensors')
    expect(q('auto-organize-move-to').textContent).toContain('SDXL')
    expect(q('auto-organize-base-dir').textContent).toContain('/root/loras')

    q('auto-organize-tab-issues').click()
    await nextTick()
    expect(qAll('auto-organize-move-row')).toHaveLength(0)
    expect(qAll('auto-organize-conflict-row')).toHaveLength(1)
    expect(q('auto-organize-conflict-row').textContent).toContain('Gamma')
    expect(q('auto-organize-conflict-row').textContent).toContain('Target already exists')
    expect(q('auto-organize-conflict-row').textContent).toContain('Target file already exists')

    q('auto-organize-tab-skipped').click()
    await nextTick()
    expect(qAll('auto-organize-skipped-row')).toHaveLength(1)
    expect(q('auto-organize-skipped-row').textContent).toContain('Delta')
    expect(q('auto-organize-skipped-row').textContent).toContain('Already organized')

    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(false)
    expect(q('auto-organize-apply').textContent).toContain('Move 2 files')
    const footerButtons = q('auto-organize-dialog').querySelectorAll('footer button')
    expect(footerButtons).toHaveLength(2)
    expect(Array.from(footerButtons).map((b) => b.getAttribute('data-testid'))).toEqual([
      'auto-organize-cancel',
      'auto-organize-apply',
    ])
    expect(maybeQ('auto-organize-confirm-banner')).toBeNull()
    expect(maybeQ('auto-organize-confirm-apply')).toBeNull()
    expect(wrapper.emitted('applied')).toBeUndefined()
  })

  it('shows concise subtitle and no banner when 0 issues and moves exist', async () => {
    mockAutoOrganize.mockResolvedValueOnce(backendPreview({
      summary: { total: 2, success: 2, skipped: 0, failures: 0 },
      results: [],
      planned_moves: [
        { model: 'Same Title', from: '/m/loras/Flux.2 Klein 9B/character/v4.safetensors', to: '/m/loras/Pony/anime/v4.safetensors' },
        { model: 'Same Title', from: '/m/loras/Flux.2 Klein 9B/character/v5.safetensors', to: '/m/loras/Pony/anime/v5.safetensors' },
      ],
    }))
    mountDialog()
    await settle()
    expect(maybeQ('auto-organize-notice')).toBeNull()
    expect(q('auto-organize-scope').textContent?.trim()).toBe('All models')
    expect(q('auto-organize-tab-issues').querySelector('span.text-amber')).toBeNull()
    expect(q('auto-organize-dialog').textContent).not.toContain('Preview only')
    const rows = qAll('auto-organize-move-row')
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain('v4')
    expect(rows[1].textContent).not.toContain('.safetensors')
    expect(rows[0].textContent).toContain('Flux.2 Klein 9B/character')
    expect(rows[0].textContent).toContain('Pony/anime')
    expect(rows[0].textContent).not.toContain('/m/loras/Flux.2')
    expect(q('auto-organize-dialog').textContent).not.toContain('DRY RUN')
  })

  it('includes global exclusions in apply payload emitted to parent', async () => {
    useUiStore(pinia).settings.auto_organize_exclusions = ['curated/*', '*_temp.safetensors']
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    const wrapper = mountDialog({ filePaths: ['/root/loras/a.safetensors'] })
    await settle()

    expect(q('auto-organize-global-exclusions').textContent).toContain('curated/*')
    q('auto-organize-apply').click()
    await settle()

    expect(wrapper.emitted('apply')).toEqual([[
      { dryRun: false, filePaths: ['/root/loras/a.safetensors'], exclusionPatterns: ['curated/*', '*_temp.safetensors'] },
    ]])
    expect(wrapper.emitted('close')).toHaveLength(1)
    // Apply itself is executed by the external runner, not inside the dialog.
    expect(mockAutoOrganize).toHaveBeenCalledTimes(1)
  })

  it('renders scope label for selected file paths and legacy top-level mock counters', async () => {
    mockAutoOrganize.mockResolvedValueOnce({
      success: true, dry_run: true, total: 1, success_count: 1,
      planned_moves: [{ model: 'Alpha', from: '/m/a.safetensors', to: '/m/FLUX/a.safetensors' }],
    })
    mountDialog({ filePaths: ['/m/a.safetensors', '/m/b.safetensors'] })
    await settle()
    expect(q('auto-organize-scope').textContent?.trim()).toBe('2 selected')
    expect(q('auto-organize-scope').textContent).not.toContain('Scope:')
    expect(q('auto-organize-tab-moves').textContent).toContain('Moves (1)')
    expect(qAll('auto-organize-move-row')).toHaveLength(1)
    expect(mockAutoOrganize).toHaveBeenCalledWith({
      dryRun: true, filePaths: ['/m/a.safetensors', '/m/b.safetensors'], exclusionPatterns: undefined,
    })
  })

  it('filters within active Moves / Skipped / Issues tab by search text', async () => {
    mountDialog()
    await settle()
    q('auto-organize-tab-issues').click()
    await nextTick()
    expect(qAll('auto-organize-conflict-row')).toHaveLength(1)

    q('auto-organize-tab-moves').click()
    await nextTick()
    const search = q<HTMLInputElement>('auto-organize-search')
    search.value = 'Illustrious'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(qAll('auto-organize-move-row')).toHaveLength(1)
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('Beta')

    search.value = 'no-such-model'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(qAll('auto-organize-move-row')).toHaveLength(0)
    expect(q('auto-organize-empty-plan').textContent).toContain('No results match your search')
  })

  it('refreshes preview via toolbar icon button and copies report via the ⋯ menu (Escape / outside click close menu)', async () => {
    mountDialog()
    await settle()

    const refreshBtn = q<HTMLButtonElement>('auto-organize-preview')
    expect(refreshBtn.getAttribute('aria-label')).toBeTruthy()
    expect(refreshBtn.getAttribute('title')).toBeTruthy()
    expect(maybeQ('auto-organize-copy-report')).toBeNull()

    const moreBtn = q<HTMLButtonElement>('auto-organize-more-menu')
    expect(moreBtn.getAttribute('aria-haspopup')).toBe('menu')
    expect(moreBtn.getAttribute('aria-expanded')).toBe('false')
    moreBtn.click()
    await nextTick()
    expect(moreBtn.getAttribute('aria-expanded')).toBe('true')

    const copyItem = q<HTMLButtonElement>('auto-organize-copy-report')
    expect(copyItem.getAttribute('role')).toBe('menuitem')
    expect(copyItem.disabled).toBe(false)
    copyItem.click()
    await settle()
    expect(mockCopyText).toHaveBeenCalledTimes(1)
    expect(String(mockCopyText.mock.calls[0][0])).toContain('/root/loras/a.safetensors')
    expect(maybeQ('auto-organize-menu')).toBeNull()

    // Reopen menu and dismiss with Escape without closing the dialog.
    moreBtn.click()
    await nextTick()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()
    expect(maybeQ('auto-organize-menu')).toBeNull()
    expect(maybeQ('auto-organize-dialog')).not.toBeNull()

    // Outside mousedown closes the menu.
    moreBtn.click()
    await nextTick()
    q('auto-organize-search').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await nextTick()
    expect(maybeQ('auto-organize-menu')).toBeNull()

    q('auto-organize-preview').click()
    await settle()
    expect(mockAutoOrganize).toHaveBeenCalledTimes(2)
    expect(mockAutoOrganize).toHaveBeenLastCalledWith(expect.objectContaining({ dryRun: true }))
  })

  it('makes 0-move disabled button concise and self-explanatory (Move 0 files label + tooltip, no banner)', async () => {
    mockAutoOrganize.mockResolvedValueOnce(
      backendPreview({
        summary: { total: 3, success: 0, skipped: 3, failures: 0 },
        planned_moves: [],
        results: [{ model: 'Alpha', success: false, status: 'skipped', reason: 'already_organized' }],
      }),
    )
    mountDialog()
    await settle()

    const btn = q<HTMLButtonElement>('auto-organize-apply')
    expect(btn.disabled).toBe(true)
    expect(btn.textContent?.trim()).toBe('Move 0 files')
    expect(btn.getAttribute('title')).toBeTruthy()
    expect(btn.getAttribute('title')).toContain('All models are already in the correct location')
    expect(maybeQ('auto-organize-notice')).toBeNull()
    expect(q('auto-organize-dialog').textContent).not.toContain('No Moves to Apply')
    expect(q('auto-organize-empty-plan').textContent).toContain('No models need to be moved')
    expect(mockOpenSocket).not.toHaveBeenCalled()
  })

  it('recovers from preview failure via Retry button instead of leaving a dead disabled button', async () => {
    mockAutoOrganize.mockRejectedValueOnce(new Error('No model roots configured'))
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mountDialog()
    await settle()

    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(true)
    expect(q('auto-organize-error').textContent).toContain('No model roots configured')
    expect(maybeQ('auto-organize-preview-failed')).not.toBeNull()

    q('auto-organize-preview-retry').click()
    await settle()
    expect(mockAutoOrganize).toHaveBeenCalledTimes(2)
    expect(maybeQ('auto-organize-preview-failed')).toBeNull()
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(false)
    expect(q('auto-organize-apply').textContent).toContain('Move 2 files')
  })

  it('uses translated labels in Chinese locale', async () => {
    setI18nMessagesForTests('zh-CN', {
      modals: {
        autoOrganizePreview: {
          title: '预览自动整理',
          moveCount: '移动 {count} 个文件',
          movesTab: '移动（{count}）',
          skippedTab: '已跳过（{count}）',
          issuesTab: '问题（{count}）',
          scopeAll: '所有模型',
        },
      },
    }, {})
    mountDialog()
    await settle()
    expect(q('auto-organize-dialog').textContent).toContain('预览自动整理')
    expect(q('auto-organize-scope').textContent?.trim()).toBe('所有模型')
    expect(q('auto-organize-tab-moves').textContent).toContain('移动（2）')
    expect(q('auto-organize-tab-skipped').textContent).toContain('已跳过（1）')
    expect(q('auto-organize-tab-issues').textContent).toContain('问题（1）')
    expect(q('auto-organize-apply').textContent).toContain('移动 2 个文件')
    expect(q('auto-organize-apply').textContent).not.toContain('[TODO')
  })

  it('emits apply and closes immediately on Organize click without blocking on apply API', async () => {
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    const wrapper = mountDialog({ filePaths: ['/root/loras/a.safetensors'] })
    await settle()

    q('auto-organize-apply').click()
    await settle()

    expect(wrapper.emitted('apply')).toEqual([[
      { dryRun: false, filePaths: ['/root/loras/a.safetensors'], exclusionPatterns: undefined },
    ]])
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(mockAutoOrganize).toHaveBeenCalledTimes(1)
  })

  it('opens initialResult directly in result review mode without running dry-run preview', async () => {
    const resultDto = {
      success: true, dry_run: false,
      summary: { total: 2, success: 1, skipped: 0, failures: 1 },
      results: [{ model: 'Beta', success: false, status: 'issue', reason: 'move_failed', message: 'Permission denied on target folder' }],
      message: 'Auto-organize partially failed',
    }
    const wrapper = mountDialog({ initialResult: resultDto, filePaths: ['/root/loras/a.safetensors'] })
    await settle()

    expect(mockAutoOrganize).not.toHaveBeenCalled()
    expect(q('auto-organize-dialog').textContent).toContain('Auto-organize results')
    expect(maybeQ('auto-organize-tab-moves')).toBeNull()
    expect(maybeQ('auto-organize-preview-list')).toBeNull()
    const warning = q('auto-organize-apply-warning')
    expect(warning.textContent).toContain('Permission denied on target folder')
    expect(qAll('auto-organize-conflict-row')).toHaveLength(1)
    expect(q('auto-organize-tab-issues').getAttribute('aria-selected')).toBe('true')
    expect(q('auto-organize-apply').textContent).toContain('Close')
    expect(maybeQ('auto-organize-cancel')).toBeNull()

    q('auto-organize-apply').click()
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('supports Copy Report and Refresh Preview from initialResult mode (including legacy counters)', async () => {
    const legacyDto = {
      dry_run: false, success_count: 1, failure_count: 1, total: 2,
      results: [{ model: 'Beta', success: false, message: 'Legacy conflict message' }],
    }
    const wrapper = mountDialog({ initialResult: legacyDto })
    await settle()

    expect(q('auto-organize-apply-warning').textContent).toContain('Legacy conflict message')
    expect(maybeQ('auto-organize-footer-note')).toBeNull()
    expect(maybeQ('auto-organize-copy-report')).toBeNull()
    q('auto-organize-more-menu').click()
    await nextTick()
    expect(q<HTMLButtonElement>('auto-organize-copy-report').disabled).toBe(false)
    q('auto-organize-copy-report').click()
    await settle()
    expect(mockCopyText).toHaveBeenCalledWith(expect.stringContaining('=== Auto-Organize Result Report ==='))
    expect(mockCopyText).toHaveBeenCalledWith(expect.stringContaining('Legacy conflict message'))

    q('auto-organize-preview').click()
    await settle()
    expect(mockAutoOrganize).toHaveBeenCalledTimes(1)
    expect(mockAutoOrganize).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }))
    expect(maybeQ('auto-organize-preview-list')).not.toBeNull()
  })

  it('initialResult with clean summary opens on Skipped tab instead of empty Issues and Escape closes', async () => {
    const cleanDto = {
      success: true, dry_run: false,
      summary: { total: 5, success: 3, skipped: 2, failures: 0 },
      results: [], message: 'Done',
    }
    const wrapper = mountDialog({ initialResult: cleanDto })
    await settle()
    expect(maybeQ('auto-organize-tab-moves')).toBeNull()
    expect(maybeQ('auto-organize-apply-warning')).toBeNull()
    expect(q('auto-organize-result-summary').textContent).toContain('3 moved')
    expect(q('auto-organize-tab-skipped').getAttribute('aria-selected')).toBe('true')
    expect(q('auto-organize-tab-issues').getAttribute('aria-selected')).toBe('false')
    await settle()
    expect(q('auto-organize-empty-plan').textContent).not.toContain('No models will be skipped')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('closes on Escape even while preview dry-run is still loading (never traps user)', async () => {
    mockAutoOrganize.mockImplementationOnce(() => new Promise(() => {}))
    const wrapper = mountDialog()
    await settle()
    expect(q('auto-organize-apply').textContent).toContain('Calculating preview')
    const busyEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(busyEscape)
    await settle()
    expect(busyEscape.defaultPrevented).toBe(true)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('emits close on idle Escape and focuses Cancel on open', async () => {
    const wrapper = mountDialog()
    await settle()
    expect(document.activeElement).toBe(q('auto-organize-cancel'))
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(escape)
    await settle()
    expect(escape.defaultPrevented).toBe(true)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('applied')).toBeUndefined()
  })
})

describe('AutoOrganizeDialog — directory diff emphasis and rule row', () => {
  it('highlights only changed directory segments and removes the sample target arrow', async () => {
    const wrapper = mountDialog()
    await settle()
    // backendPreview default first move changes folder segment; inspect segments with data-hl markers
    const fromSegs = qAll('auto-organize-from-seg')
    const toSegs = qAll('auto-organize-to-seg')
    expect(fromSegs.length).toBeGreaterThan(0)
    expect(toSegs.length).toBeGreaterThan(0)
    const rule = q('auto-organize-rule').textContent || ''
    expect(rule).toContain('Organizing with:')
    expect(rule).not.toContain('→')
    const toCell = q('auto-organize-move-to')
    expect(toCell.getAttribute('title')).not.toContain('.safetensors')
  })

  it('applies amber/accent 600 to changed segments, subtle 400 to unchanged segments, and faint separators without chips', async () => {
    mockAutoOrganize.mockResolvedValueOnce(
      backendPreview({
        planned_moves: [
          {
            model: 'Alpha',
            from: '/root/loras/Flux/character/a.safetensors',
            to: '/root/loras/SDXL/character/a.safetensors',
          },
        ],
        summary: { total: 1, success: 1, skipped: 0, failures: 0 },
        results: [],
      }),
    )
    mountDialog()
    await settle()

    const fromSegs = qAll('auto-organize-from-seg')
    const toSegs = qAll('auto-organize-to-seg')
    expect(fromSegs.map((el) => el.getAttribute('data-hl'))).toEqual(['true', 'false'])
    expect(toSegs.map((el) => el.getAttribute('data-hl'))).toEqual(['true', 'false'])

    expect(fromSegs[0].classList.contains('font-semibold')).toBe(true)
    expect(fromSegs[0].classList.contains('text-amber')).toBe(true)
    expect(toSegs[0].classList.contains('font-semibold')).toBe(true)
    expect(toSegs[0].classList.contains('text-accent')).toBe(true)

    for (const unchanged of [fromSegs[1], toSegs[1]]) {
      expect(unchanged.classList.contains('font-normal')).toBe(true)
      expect(unchanged.classList.contains('text-subtle')).toBe(true)
      expect(unchanged.classList.contains('text-muted')).toBe(false)
      expect(unchanged.className).not.toMatch(/bg-/)
    }

    const fromCell = q('auto-organize-move-from')
    expect(fromCell.textContent).toContain('Flux/character')
    expect(fromCell.querySelector('.text-faint')?.textContent).toBe('/')
  })
})
