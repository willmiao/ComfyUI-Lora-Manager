import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import DeleteFolderDialog from '@/features/library/components/DeleteFolderDialog.vue'
import { deleteFolderByPath, type DeleteFolderResultDto } from '@/api/lora'
import { setI18nMessagesForTests } from '@/i18n'
import { useToastStore } from '@/stores/toasts'

vi.mock('@/api/lora', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...actual,
    deleteFolderByPath: vi.fn(),
  }
})

const mockDeleteFolder = vi.mocked(deleteFolderByPath)

let wrappers: VueWrapper[] = []
let pinia: Pinia
let queryClient: QueryClient

const FOLDER = '/library/loras/SDXL/old-empty-folder'

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountDialog(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(DeleteFolderDialog, {
    attachTo: document.body,
    props: { open: true, folderPath: FOLDER, ...props },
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

function deletableManifest(overrides: Partial<DeleteFolderResultDto> = {}): DeleteFolderResultDto {
  return {
    success: true,
    dry_run: true,
    folder_path: FOLDER,
    model_count: 0,
    excluded_model_count: 0,
    file_count: 3,
    dir_count: 1,
    symlink_count: 0,
    total_bytes: 1200,
    ...overrides,
  }
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  pinia = createPinia()
  queryClient = new QueryClient()
  mockDeleteFolder.mockReset()
  mockDeleteFolder.mockResolvedValue(deletableManifest())
  useToastStore(pinia).clearAll()
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  wrappers = []
  useToastStore(pinia).clearAll()
  queryClient.clear()
  document.body.innerHTML = ''
})

describe('DeleteFolderDialog', () => {
  it('fetches dry-run manifest on open, shows loading skeleton then truthful non-model counts and permanent warning', async () => {
    let resolveDry!: (value: DeleteFolderResultDto) => void
    mockDeleteFolder.mockImplementationOnce(
      () =>
        new Promise<DeleteFolderResultDto>((resolve) => {
          resolveDry = resolve
        }),
    )
    mountDialog({ rootLabel: 'SDXL' })
    await settle()

    expect(mockDeleteFolder).toHaveBeenCalledWith(FOLDER, true)
    expect(maybeQ('delete-folder-loading')).not.toBeNull()

    resolveDry(deletableManifest({ file_count: 5, dir_count: 2 }))
    await settle()

    expect(maybeQ('delete-folder-loading')).toBeNull()
    const dialog = q('delete-folder-dialog')
    expect(dialog.getAttribute('role')).toBe('alertdialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    const labelId = dialog.getAttribute('aria-labelledby')
    const descId = dialog.getAttribute('aria-describedby')
    expect(labelId && document.getElementById(labelId)).toBeTruthy()
    expect(descId && document.getElementById(descId)).toBeTruthy()

    expect(q('delete-folder-path').textContent?.replace(/\s+/g, '')).toContain(FOLDER)
    expect(q('delete-folder-path').querySelector('wbr')).not.toBeNull()

    expect(q('delete-folder-model-count').textContent?.trim()).toBe('0')
    expect(q('delete-folder-file-count').textContent?.trim()).toBe('5')
    expect(q('delete-folder-dir-count').textContent?.trim()).toBe('2')

    const warning = q('delete-folder-permanent-warning')
    expect(warning.textContent?.toLowerCase()).toContain('permanently')
    expect(warning.textContent).not.toContain('20s')
    expect(dialog.textContent).not.toContain('20s')

    const confirm = q<HTMLButtonElement>('delete-folder-confirm')
    expect(confirm.disabled).toBe(false)
    expect(confirm.textContent).toContain('Delete folder')
    expect(confirm.classList.contains('bg-danger-solid')).toBe(true)
    expect(confirm.classList.contains('text-danger-solid-ink')).toBe(true)
    expect(confirm.classList.contains('bg-danger')).toBe(false)
    expect(confirm.classList.contains('text-white')).toBe(false)

    // Focus defaults to Cancel, never the destructive confirm.
    expect(document.activeElement).toBe(q('delete-folder-cancel'))
  })

  it('permanently deletes on confirm, invalidates queries, shows honest toast and emits deleted + close', async () => {
    mockDeleteFolder.mockResolvedValueOnce(deletableManifest())
    mockDeleteFolder.mockResolvedValueOnce(deletableManifest({ success: true, dry_run: false }))
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    const wrapper = mountDialog()
    await settle()

    q('delete-folder-confirm').click()
    await settle()

    expect(mockDeleteFolder).toHaveBeenCalledTimes(2)
    expect(mockDeleteFolder).toHaveBeenNthCalledWith(2, FOLDER, false)
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['loras'] })
    expect(wrapper.emitted('deleted')).toEqual([[FOLDER]])
    expect(wrapper.emitted('close')).toHaveLength(1)
    const successToasts = useToastStore(pinia).items.filter((item) => item.kind === 'success')
    expect(successToasts.some((item) => item.message === 'Folder deleted permanently')).toBe(true)
  })

  it('disables confirm for not_empty refusal with nested manifest counts and highlights hidden excluded models', async () => {
    mockDeleteFolder.mockResolvedValueOnce({
      success: false,
      code: 'not_empty',
      error: 'Folder still contains 3 model file(s), 2 of them excluded from the library',
      manifest: {
        model_count: 3,
        excluded_model_count: 2,
        file_count: 1,
        dir_count: 0,
        symlink_count: 0,
      },
    })
    const wrapper = mountDialog()
    await settle()

    const confirm = q<HTMLButtonElement>('delete-folder-confirm')
    expect(confirm.disabled).toBe(true)
    expect(q('delete-folder-model-count').textContent?.trim()).toBe('3')
    expect(q('delete-folder-excluded-warning').textContent).toContain('Includes 2 hidden/excluded model file(s)')
    expect(q('delete-folder-not-empty-warning').textContent).toContain('Folder contains 3 model file(s)')
    expect(q('delete-folder-not-empty-warning').textContent).toContain('Manage excluded')
    expect(maybeQ('delete-folder-permanent-warning')).toBeNull()

    confirm.click()
    await settle()
    expect(mockDeleteFolder).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('deleted')).toBeUndefined()
  })

  it.each([
    { code: 'protected', error: 'This folder holds the recipe library and cannot be deleted from here', amber: false },
    { code: 'busy', error: 'A staged delete is still pending inside this folder; wait for the undo window to expire', amber: true },
    { code: undefined, error: 'Symlinked folders cannot be deleted', amber: false },
    { code: undefined, error: 'The library root itself cannot be deleted', amber: false },
  ])('disables confirm on refusal code=$code error=$error', async ({ code, error }) => {
    mockDeleteFolder.mockResolvedValueOnce({
      success: false,
      ...(code ? { code } : {}),
      error,
    })
    const wrapper = mountDialog()
    await settle()

    expect(q<HTMLButtonElement>('delete-folder-confirm').disabled).toBe(true)
    const refusal = q('delete-folder-refusal')
    expect(refusal.textContent).toContain(error)
    expect(refusal.getAttribute('role')).toBe('alert')
    if (code === 'protected') expect(refusal.textContent).toContain('Protected folder')

    // Escape still closes when idle (only busy non-dry-run blocks Escape).
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('handles missing folder with Remove from list calling non-dry-run and emitting deleted', async () => {
    mockDeleteFolder.mockResolvedValueOnce({ success: false, code: 'missing', error: 'Folder no longer exists' })
    mockDeleteFolder.mockResolvedValueOnce({ success: true, code: 'missing', already_missing: true })
    const wrapper = mountDialog()
    await settle()

    expect(q('delete-folder-missing-notice').textContent).toContain(
      'Folder no longer exists on disk — remove from library list',
    )
    const confirm = q<HTMLButtonElement>('delete-folder-confirm')
    expect(confirm.disabled).toBe(false)
    expect(confirm.textContent).toContain('Remove from list')

    confirm.click()
    await settle()

    expect(mockDeleteFolder).toHaveBeenNthCalledWith(2, FOLDER, false)
    expect(wrapper.emitted('deleted')).toEqual([[FOLDER]])
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(useToastStore(pinia).items.some((item) => item.kind === 'success')).toBe(true)
  })

  it('never toasts success or closes when real delete returns a refusal body', async () => {
    mockDeleteFolder.mockResolvedValueOnce(deletableManifest())
    mockDeleteFolder.mockResolvedValueOnce({
      success: false,
      code: 'not_empty',
      error: 'Folder still contains 1 model file(s)',
      manifest: { model_count: 1, excluded_model_count: 0, file_count: 3, dir_count: 1 },
    })
    const wrapper = mountDialog()
    await settle()

    q('delete-folder-confirm').click()
    await settle()

    expect(wrapper.emitted('deleted')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(q('delete-folder-error').getAttribute('role')).toBe('alert')
    expect(q('delete-folder-error').textContent).toContain('Folder still contains 1 model file(s)')
    expect(useToastStore(pinia).items.some((item) => item.kind === 'success')).toBe(false)
    expect(q<HTMLButtonElement>('delete-folder-confirm').disabled).toBe(true)
  })

  it('catches network errors on real delete with inline error + toast.error and keeps dialog open', async () => {
    mockDeleteFolder.mockResolvedValueOnce(deletableManifest())
    mockDeleteFolder.mockRejectedValueOnce(new Error('Network timeout'))
    const wrapper = mountDialog()
    await settle()

    q('delete-folder-confirm').click()
    await settle()

    expect(q('delete-folder-error').textContent).toContain('Network timeout')
    expect(useToastStore(pinia).items.some((item) => item.kind === 'error' && item.message.includes('Network timeout'))).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(q<HTMLButtonElement>('delete-folder-confirm').disabled).toBe(false)
  })

  it('ignores Escape and disables close controls only while real delete is busy, then allows Escape when idle', async () => {
    let resolveReal!: (value: DeleteFolderResultDto) => void
    mockDeleteFolder.mockResolvedValueOnce(deletableManifest())
    mockDeleteFolder.mockImplementationOnce(
      () =>
        new Promise<DeleteFolderResultDto>((resolve) => {
          resolveReal = resolve
        }),
    )
    const wrapper = mountDialog()
    await settle()

    q('delete-folder-confirm').click()
    await settle()

    expect(q<HTMLButtonElement>('delete-folder-cancel').disabled).toBe(true)
    expect(q<HTMLButtonElement>('delete-folder-close').disabled).toBe(true)

    const busyEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(busyEscape)
    await settle()
    expect(busyEscape.defaultPrevented).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()

    resolveReal(deletableManifest({ success: true, dry_run: false }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1) // closed by success
    await wrapper.setProps({ open: false })
    await settle()

    // Allow closing during dry-run loading (not a real delete in flight).
    let resolveDry!: (value: DeleteFolderResultDto) => void
    mockDeleteFolder.mockImplementationOnce(
      () =>
        new Promise<DeleteFolderResultDto>((resolve) => {
          resolveDry = resolve
        }),
    )
    const wrapper2 = mountDialog({ folderPath: '/other/loading-folder' })
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper2.emitted('close')).toHaveLength(1)
    resolveDry(deletableManifest())
  })

  it('restores focus to opener with focusVisible option when closed', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    const wrapper = mountDialog()
    await settle()
    expect(document.activeElement).toBe(q('delete-folder-cancel'))

    await wrapper.setProps({ open: false })
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(trigger)
  })
})
