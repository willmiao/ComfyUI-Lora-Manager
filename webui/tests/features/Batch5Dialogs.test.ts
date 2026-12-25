import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import FilenameTemplateDialog from '@/features/library/components/FilenameTemplateDialog.vue'
import AutoOrganizeDialog from '@/features/library/components/AutoOrganizeDialog.vue'
import {
  autoOrganizeLoras,
  cancelCurrentLoraTask,
  runFilenameTemplate,
  type AutoOrganizeResultDto,
  type FilenameTemplateRunDto,
} from '@/api/lora'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { setI18nMessagesForTests } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { useToastStore } from '@/stores/toasts'
import enCatalog from '../../../locales/en.json'

vi.mock('@/api/lora', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...actual,
    runFilenameTemplate: vi.fn(),
    cancelCurrentLoraTask: vi.fn(),
    autoOrganizeLoras: vi.fn(),
  }
})

vi.mock('@/lib/wsProgress', () => ({
  openDownloadProgressSocket: vi.fn().mockReturnValue({ close: vi.fn() }),
}))

vi.mock('@/runtime/bridge', () => ({
  openLegacy: vi.fn(),
  legacyUrlFor: vi.fn(() => '/loras?ui=legacy'),
}))

vi.mock('@/runtime/adapter', () => ({
  runtime: { wsUrl: (path: string) => `ws://127.0.0.1:8188${path}` },
}))

const mockRunTemplate = vi.mocked(runFilenameTemplate)
const mockCancelTask = vi.mocked(cancelCurrentLoraTask)
const mockAutoOrganize = vi.mocked(autoOrganizeLoras)
const mockOpenSocket = vi.mocked(openDownloadProgressSocket)

let wrappers: VueWrapper[] = []
let pinia: Pinia
let queryClient: QueryClient

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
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

function mountWithQuery(component: unknown, props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(component as never, {
    attachTo: document.body,
    props: { open: true, ...props },
    global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
  } as never)
  wrappers.push(wrapper)
  return wrapper
}

function templatePreview(): FilenameTemplateRunDto {
  return {
    success: true,
    dry_run: true,
    summary: { total: 5, success: 2, skipped: 2, failures: 1 },
    planned_moves: [
      { model: 'Alpha', from: '/root/alpha.safetensors', to: '/root/Artist-Alpha.safetensors' },
      { model: 'Beta', from: '/root/beta.safetensors', to: '/root/Artist-Beta.safetensors' },
    ],
    results: [{ model: 'PreviewOnlyFail', success: false, message: 'Preview dry-run collision' }],
  }
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  pinia = createPinia()
  queryClient = new QueryClient()
  mockRunTemplate.mockReset()
  mockCancelTask.mockReset().mockResolvedValue(undefined)
  mockAutoOrganize.mockReset()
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

describe('Batch 5 — FilenameTemplateDialog robustness', () => {
  it('renders applyResult counts/rows (not preview), merges sample_results failures, dedupes, and shows applyResult truncated note', async () => {
    mockRunTemplate
      .mockResolvedValueOnce(templatePreview())
      .mockResolvedValueOnce({
        success: false,
        dry_run: false,
        summary: { total: 4, success: 1, skipped: 0, failures: 3 },
        results_truncated: true,
        results: [
          { model: 'Beta', file_path: '/root/beta.safetensors', success: false, message: 'Apply conflict Beta' },
          { model: 'Delta', file_path: '/root/delta.safetensors', success: false, message: 'Apply conflict Delta' },
        ],
        sample_results: [
          { model: 'Beta', file_path: '/root/beta.safetensors', success: false, message: 'Apply conflict Beta' },
          { model: 'SampleOnly', file_path: '/root/sample.safetensors', success: false, message: 'Sample-only failure' },
          { model: 'RenamedOk', success: true, status: 'ok' },
        ],
      })

    const wrapper = mountWithQuery(FilenameTemplateDialog)
    await settle()

    // Preview baseline
    expect(q('filename-template-tab-moves').textContent).toContain('Moves (2)')
    q('filename-template-tab-issues').click()
    await settle()
    expect(qAll('filename-template-issue-row').some((el) => el.textContent?.includes('PreviewOnlyFail'))).toBe(true)

    q('filename-template-apply').click()
    await settle()

    expect(maybeQ('filename-template-summary')).toBeNull()
    expect(q('filename-template-tab-moves').textContent).toContain('Moves (1)')
    expect(q('filename-template-tab-issues').textContent).toContain('Issues (3)')
    expect(maybeQ('filename-template-truncated')).not.toBeNull()

    const issueRows = qAll('filename-template-issue-row').map((el) => el.textContent || '')
    expect(issueRows.join(' ')).not.toContain('PreviewOnlyFail')
    expect(issueRows.join(' ')).not.toContain('RenamedOk')
    expect(issueRows.filter((text) => text.includes('Apply conflict Beta'))).toHaveLength(1)
    expect(issueRows.join(' ')).toContain('Apply conflict Delta')
    expect(issueRows.join(' ')).toContain('Sample-only failure')
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('falls back to sample_results failures when results is missing or empty', async () => {
    mockRunTemplate.mockResolvedValueOnce({
      ...templatePreview(),
      results: undefined,
      results_truncated: true,
      sample_results: [
        { model: 'SampleOnly', success: false, message: 'Failure only present in sample_results' },
        { model: 'Fine', success: true, message: 'ok' },
      ],
    })
    mountWithQuery(FilenameTemplateDialog)
    await settle()

    q('filename-template-tab-issues').click()
    await settle()
    const issueRows = qAll('filename-template-issue-row')
    expect(issueRows).toHaveLength(1)
    expect(issueRows[0].textContent).toContain('Failure only present in sample_results')
  })

  it('Cancel button during busy apply calls cancelCurrentLoraTask once and cancelled result warns without closing', async () => {
    let resolveApply!: (value: FilenameTemplateRunDto) => void
    mockRunTemplate
      .mockResolvedValueOnce(templatePreview())
      .mockImplementationOnce(() => new Promise<FilenameTemplateRunDto>((r) => { resolveApply = r }))

    const wrapper = mountWithQuery(FilenameTemplateDialog)
    await settle()

    q('filename-template-apply').click()
    await settle()

    const cancelBtn = q<HTMLButtonElement>('filename-template-cancel')
    expect(cancelBtn.disabled).toBe(false)
    expect(q<HTMLButtonElement>('filename-template-close').disabled).toBe(true)

    cancelBtn.click()
    await nextTick()
    cancelBtn.click()
    await nextTick()

    expect(mockCancelTask).toHaveBeenCalledTimes(1)
    expect(cancelBtn.textContent?.toLowerCase()).toContain('cancelling')

    // Escape while busy must not emit close underneath active apply.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()

    resolveApply({
      success: false,
      dry_run: false,
      status: 'cancelled',
      summary: { total: 5, success: 1, skipped: 0, failures: 1 },
      results: [{ model: 'PartialItem', success: false, message: 'Stopped mid-run' }],
    })
    await settle()

    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('applied')).toBeUndefined()
    expect(maybeQ('filename-template-dialog')).not.toBeNull()
    expect(q('filename-template-cancelled-banner').textContent).toContain('Rename/move task cancelled')
    expect(qAll('filename-template-issue-row').map((el) => el.textContent || '').join(' ')).toContain('PartialItem')

    const toasts = useToastStore(pinia).items
    expect(toasts.some((item) => item.kind === 'success')).toBe(false)
    expect(toasts.some((item) => item.kind === 'warning' && item.message.includes('Rename/move task cancelled'))).toBe(true)
  })

  it('does not swallow Escape belonging to Settings modal opened above it', async () => {
    mockRunTemplate.mockResolvedValueOnce(templatePreview())
    const wrapper = mountWithQuery(FilenameTemplateDialog)
    await settle()
    useUiStore(pinia).settingsDialogOpen = true

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()
  })
})

describe('Batch 5 — AutoOrganizeDialog robustness', () => {
  function mountAo(props: Record<string, unknown> = {}) {
    return mountWithQuery(AutoOrganizeDialog, props)
  }

  it('resolves .safetensors filename and full path title from unambiguous stem/context for title-only failure rows', async () => {
    const initialResult: AutoOrganizeResultDto = {
      success: true,
      dry_run: false,
      summary: { total: 3, success: 1, skipped: 0, failures: 2 },
      results: [
        { model: 'My LoRA', success: false, status: 'issue', reason: 'move_failed', message: 'Failed to move model' },
        { model: 'Mapped Title', success: false, status: 'issue', reason: 'target_exists', message: 'Target exists' },
      ],
    }
    // Provide context filePaths where stems match, plus extra result rows with `from` mapping a different title.
    const dtoWithSkippedMapping: AutoOrganizeResultDto = {
      ...initialResult,
      results: [
        ...initialResult.results!,
        { model: 'Mapped Title', success: false, status: 'skipped', reason: 'already_organized', message: 'Already organized', from: '/root/loras/actual_mapped.safetensors' },
      ],
    }
    mountAo({
      initialResult: dtoWithSkippedMapping,
      filePaths: ['/root/loras/sub/My LoRA.safetensors', '/root/loras/unrelated.safetensors'],
    })
    await settle()

    const files = qAll('auto-organize-issue-file')
    expect(files.length).toBeGreaterThanOrEqual(1)
    const myLoraFile = files.find((el) => el.textContent === 'My LoRA.safetensors')
    expect(myLoraFile).toBeTruthy()
    expect(myLoraFile!.getAttribute('title')).toBe('/root/loras/sub/My LoRA.safetensors')

    const mappedFile = files.find((el) => el.textContent === 'actual_mapped.safetensors')
    expect(mappedFile?.getAttribute('title')).toBe('/root/loras/actual_mapped.safetensors')
    // Failure row testid preserved
    expect(qAll('auto-organize-conflict-row').length).toBe(2)
  })

  it('resolves via planned_moves model label and never guesses when ambiguous', async () => {
    mockAutoOrganize.mockResolvedValueOnce({
      success: true,
      dry_run: true,
      summary: { total: 4, success: 0, skipped: 0, failures: 2 },
      planned_moves: [
        { model: 'Planned Label', from: '/root/planned_file.safetensors', to: '/root/out/planned_file.safetensors' },
        { model: 'Dup Label', from: '/root/a/dup.safetensors', to: '/root/out/a/dup.safetensors' },
        { model: 'Dup Label', from: '/root/b/dup2.safetensors', to: '/root/out/b/dup2.safetensors' },
      ],
      results: [
        { model: 'Planned Label', success: false, status: 'issue', reason: 'planned_collision', message: 'Collision A' },
        { model: 'Dup Label', success: false, status: 'issue', reason: 'planned_collision', message: 'Collision B' },
      ],
    })
    mountAo({ filePaths: ['/root/a/dup.safetensors', '/root/b/dup2.safetensors'] })
    await settle()

    q('auto-organize-tab-issues').click()
    await settle()

    const files = qAll('auto-organize-issue-file').map((el) => el.textContent)
    expect(files).toContain('planned_file.safetensors')
    // Ambiguous Dup Label is NOT mislabeled to a single wrong file; candidates listed instead.
    expect(files).not.toContain('dup.safetensors')
    expect(qAll('auto-organize-issue-candidates').some((el) => el.textContent?.includes('/root/a/dup.safetensors') && el.textContent?.includes('/root/b/dup2.safetensors'))).toBe(true)
  })

  it('defaults clean Summary runs to a non-empty tab and shows truncation note on Issues and Skipped tabs', async () => {
    const clean: AutoOrganizeResultDto = {
      success: true,
      dry_run: false,
      summary: { total: 6, success: 4, skipped: 2, failures: 0 },
      results: [
        { model: 'SkippedOne', success: false, status: 'skipped', reason: 'already_organized', from: '/r/s1.safetensors', message: 'Already organized' },
      ],
      results_truncated: true,
    }
    mountAo({ initialResult: clean, filePaths: ['/r/s1.safetensors'] })
    await settle()

    expect(q('auto-organize-tab-skipped').getAttribute('aria-selected')).toBe('true')
    expect(q('auto-organize-tab-issues').getAttribute('aria-selected')).toBe('false')
    expect(maybeQ('auto-organize-truncated-note')).not.toBeNull()

    q('auto-organize-tab-issues').click()
    await settle()
    expect(q('auto-organize-tab-issues').getAttribute('aria-selected')).toBe('true')
    expect(maybeQ('auto-organize-truncated-note')).not.toBeNull()
  })

  it('wraps Tab and Shift+Tab focus inside dialog and restores focus on close', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = 'open summary'
    document.body.appendChild(trigger)
    trigger.focus()

    const wrapper = mountAo({
      initialResult: {
        success: true, dry_run: false,
        summary: { total: 2, success: 0, skipped: 0, failures: 2 },
        results: [{ model: 'X', success: false, message: 'fail' }],
      },
    })
    await settle()

    const dialog = q('auto-organize-dialog')
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])'),
    )
    const first = focusables[0]
    const last = focusables[focusables.length - 1]

    last.focus()
    expect(document.activeElement).toBe(last)
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(first)

    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(last)

    await wrapper.setProps({ open: false })
    await settle()
    expect(document.activeElement).toBe(trigger)
  })
})
