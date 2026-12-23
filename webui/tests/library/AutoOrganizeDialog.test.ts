import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import AutoOrganizeDialog from '@/features/library/components/AutoOrganizeDialog.vue'
import { autoOrganizeLoras, type AutoOrganizeResultDto } from '@/api/lora'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { setI18nMessagesForTests } from '@/i18n'
import { useTaskStore } from '@/stores/tasks'

vi.mock('@/api/lora', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...actual,
    autoOrganizeLoras: vi.fn(),
  }
})

vi.mock('@/lib/wsProgress', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/wsProgress')>()
  return {
    ...actual,
    openDownloadProgressSocket: vi.fn().mockReturnValue({ close: vi.fn() }),
  }
})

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

function mountDialog(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(AutoOrganizeDialog, {
    attachTo: document.body,
    props: {
      open: true,
      ...props,
    },
    global: {
      plugins: [pinia, [VueQueryPlugin, { queryClient }]],
    },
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

function clickTestId(testId: string): void {
  q(testId).click()
}

function samplePreview(overrides: Partial<AutoOrganizeResultDto> = {}): AutoOrganizeResultDto {
  return {
    success: true,
    dry_run: true,
    total: 4,
    success_count: 2,
    skipped_count: 2,
    failure_count: 0,
    planned_moves: [
      { model: 'Alpha', from: '/root/loras/a.safetensors', to: '/root/loras/SDXL/a.safetensors' },
      { model: 'Beta', from: '/root/loras/b.safetensors', to: '/root/loras/Illustrious/b.safetensors' },
    ],
    ...overrides,
  }
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  pinia = createPinia()
  queryClient = new QueryClient()
  mockAutoOrganize.mockReset()
  mockOpenSocket.mockClear()
  mockOpenSocket.mockReturnValue({ close: vi.fn() })
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  wrappers = []
  queryClient.clear()
  document.body.innerHTML = ''
})

describe('AutoOrganizeDialog', () => {
  it('renders scope label for full library and selected file paths', async () => {
    const wrapper = mountDialog()
    await settle()
    expect(q('auto-organize-dialog').getAttribute('role')).toBe('dialog')
    expect(q('auto-organize-scope').textContent?.trim()).toBe('All library models')
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(true)

    await wrapper.setProps({ filePaths: ['/a.safetensors', '/b.safetensors'] })
    await settle()
    expect(q('auto-organize-scope').textContent?.trim()).toBe('2 selected model(s)')

    await wrapper.setProps({ filePaths: ['/only.safetensors'] })
    await settle()
    expect(q('auto-organize-scope').textContent?.trim()).toBe('1 selected model(s)')
  })

  it('closes once on Escape with defaultPrevented and without emitting applied, and ignores when closed or busy', async () => {
    const wrapper = mountDialog()
    await settle()

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(escape)
    await settle()
    expect(escape.defaultPrevented).toBe(true)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('applied')).toBeUndefined()

    await wrapper.setProps({ open: false })
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('does not close on Escape while a preview run is busy', async () => {
    let resolvePreview!: (value: AutoOrganizeResultDto) => void
    mockAutoOrganize.mockImplementationOnce(
      () =>
        new Promise<AutoOrganizeResultDto>((resolve) => {
          resolvePreview = resolve
        }),
    )
    const wrapper = mountDialog()
    await settle()

    clickTestId('auto-organize-preview')
    await settle()
    expect(q<HTMLButtonElement>('auto-organize-cancel').disabled).toBe(true)

    const busyEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(busyEscape)
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('applied')).toBeUndefined()

    resolvePreview(samplePreview())
    await settle()
    expect(q<HTMLButtonElement>('auto-organize-cancel').disabled).toBe(false)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('runs dry-run preview and shows summary and planned move rows; apply enabled only with moves', async () => {
    mockAutoOrganize.mockResolvedValueOnce(samplePreview())
    const wrapper = mountDialog({ filePaths: ['/a.safetensors'] })
    await settle()

    clickTestId('auto-organize-preview')
    await settle()

    expect(mockAutoOrganize).toHaveBeenCalledTimes(1)
    expect(mockAutoOrganize).toHaveBeenCalledWith({
      dryRun: true,
      filePaths: ['/a.safetensors'],
      exclusionPatterns: undefined,
    })

    const summary = q('auto-organize-summary').textContent || ''
    expect(summary).toContain('2 of 4 would move')
    expect(summary).toContain('2 skipped')

    expect(maybeQ('auto-organize-preview-section')).not.toBeNull()
    expect(qAll('auto-organize-move-row')).toHaveLength(2)
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('Alpha')
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('/root/loras/a.safetensors')
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('/root/loras/SDXL/a.safetensors')
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(false)

    mockAutoOrganize.mockResolvedValueOnce(samplePreview({ total: 3, success_count: 0, skipped_count: 3, planned_moves: [] }))
    clickTestId('auto-organize-preview')
    await settle()

    expect(maybeQ('auto-organize-empty-plan')).not.toBeNull()
    expect(maybeQ('auto-organize-preview-list')).toBeNull()
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(true)
    expect(mockOpenSocket).not.toHaveBeenCalled()
  })

  it('clears preview and disables Apply when exclusions input changes', async () => {
    mockAutoOrganize.mockResolvedValueOnce(samplePreview())
    mountDialog()
    await settle()

    clickTestId('auto-organize-preview')
    await settle()
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(false)
    expect(maybeQ('auto-organize-preview-section')).not.toBeNull()

    const input = q<HTMLInputElement>('auto-organize-exclusions')
    input.value = 'ignore-me, another'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    expect(maybeQ('auto-organize-preview-section')).toBeNull()
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(true)
  })

  it('parses exclusions and requires explicit confirmation before applying, then emits applied and close', async () => {
    mockAutoOrganize.mockResolvedValueOnce(samplePreview())
    mockAutoOrganize.mockResolvedValueOnce(
      samplePreview({ dry_run: false, total: 2, success_count: 2, skipped_count: 0, message: 'Moved 2 files' }),
    )
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    const wrapper = mountDialog({ filePaths: ['/a.safetensors', '/b.safetensors'] })
    await settle()

    const input = q<HTMLInputElement>('auto-organize-exclusions')
    input.value = ' foo , \n bar ,, '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    clickTestId('auto-organize-preview')
    await settle()
    expect(mockAutoOrganize).toHaveBeenNthCalledWith(1, {
      dryRun: true,
      filePaths: ['/a.safetensors', '/b.safetensors'],
      exclusionPatterns: ['foo', 'bar'],
    })

    clickTestId('auto-organize-apply')
    await settle()
    expect(maybeQ('auto-organize-confirm-banner')).not.toBeNull()
    expect(maybeQ('auto-organize-confirm-banner')?.textContent).toContain('2 files')
    expect(mockAutoOrganize).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('applied')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()

    clickTestId('auto-organize-confirm-apply')
    await settle()

    expect(mockAutoOrganize).toHaveBeenCalledTimes(2)
    expect(mockAutoOrganize).toHaveBeenNthCalledWith(2, {
      dryRun: false,
      filePaths: ['/a.safetensors', '/b.safetensors'],
      exclusionPatterns: ['foo', 'bar'],
    })
    expect(wrapper.emitted('applied')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['loras'] })
    expect(mockOpenSocket).toHaveBeenCalledTimes(1)

    const tasks = useTaskStore(pinia)
    const entry = tasks.items.find((task) => task.id === 'auto-organize-apply')
    expect(entry).toBeDefined()
    expect(entry?.status).toBe('completed')
    expect(entry?.canCancel).toBeUndefined()
  })

  it('shows error banner and keeps dialog open when apply API rejects', async () => {
    mockAutoOrganize.mockResolvedValueOnce(samplePreview())
    mockAutoOrganize.mockRejectedValueOnce(new Error('Disk write denied'))
    const wrapper = mountDialog()
    await settle()

    clickTestId('auto-organize-preview')
    await settle()
    clickTestId('auto-organize-apply')
    await settle()
    clickTestId('auto-organize-confirm-apply')
    await settle()

    expect(q('auto-organize-error').textContent).toContain('Disk write denied')
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('applied')).toBeUndefined()
    expect(maybeQ('auto-organize-dialog')).not.toBeNull()
  })

  it('keeps dialog open and resets preview when apply returns failures without throwing', async () => {
    mockAutoOrganize.mockResolvedValueOnce(samplePreview())
    mockAutoOrganize.mockResolvedValueOnce(
      samplePreview({ dry_run: false, failure_count: 1, message: '1 file failed to move' }),
    )
    const wrapper = mountDialog()
    await settle()

    clickTestId('auto-organize-preview')
    await settle()
    clickTestId('auto-organize-apply')
    await settle()
    clickTestId('auto-organize-confirm-apply')
    await settle()

    expect(wrapper.emitted('applied')).toHaveLength(1)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(q('auto-organize-error').textContent).toContain('1 file failed to move')
    expect(maybeQ('auto-organize-preview-section')).toBeNull()
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(true)

    const entry = useTaskStore(pinia).items.find((task) => task.id === 'auto-organize-apply')
    expect(entry?.status).toBe('error')
  })
})
