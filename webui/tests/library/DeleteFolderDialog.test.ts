import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import DeleteFolderDialog from '@/features/library/components/DeleteFolderDialog.vue'
import { createModelFolder, deleteFolderByPath, forgetModelFolder, resolveFolderOnDisk, type DeleteFolderResultDto } from '@/api/lora'
import { setI18nMessagesForTests } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import enCatalog from '../../../locales/en.json'

vi.mock('@/api/lora', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...actual,
    deleteFolderByPath: vi.fn(),
    forgetModelFolder: vi.fn(),
    resolveFolderOnDisk: vi.fn(),
    createModelFolder: vi.fn(),
  }
})

const mockDeleteFolder = vi.mocked(deleteFolderByPath)
const mockForgetFolder = vi.mocked(forgetModelFolder)
const mockResolveFolder = vi.mocked(resolveFolderOnDisk)
const mockCreateFolder = vi.mocked(createModelFolder)

let wrappers: VueWrapper[] = []
let pinia: Pinia
let queryClient: QueryClient

const REL = 'SDXL/old-empty-folder'
const FOLDER = '/library/loras/SDXL/old-empty-folder'

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountDialog(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(DeleteFolderDialog, {
    attachTo: document.body,
    props: { open: true, folderRel: REL, ...props },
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
    restorable: false,
    ...overrides,
  }
}

beforeEach(() => {
  setI18nMessagesForTests('en',  {}, enCatalog as Record<string, unknown>)
  pinia = createPinia()
  queryClient = new QueryClient()
  mockDeleteFolder.mockReset()
  mockDeleteFolder.mockResolvedValue(deletableManifest())
  mockForgetFolder.mockReset().mockResolvedValue({ success: true, folder: REL })
  mockResolveFolder.mockReset().mockResolvedValue({
    success: true,
    folder: REL,
    candidates: [{ folder_path: FOLDER, root: '/library/loras', is_symlink: false }],
  })
  mockCreateFolder.mockReset().mockResolvedValue({ success: true })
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
  it('resolves folder then dry-runs single abs path; shows non-restorable manifest and permanent warning', async () => {
    let resolveDry!: (value: DeleteFolderResultDto) => void
    mockDeleteFolder.mockImplementationOnce(
      () =>
        new Promise<DeleteFolderResultDto>((resolve) => {
          resolveDry = resolve
        }),
    )
    mountDialog({ rootLabel: 'SDXL' })
    await settle()

    expect(mockResolveFolder).toHaveBeenCalledWith(REL)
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
    expect(maybeQ('delete-folder-permanent-warning')).not.toBeNull()
    expect(maybeQ('delete-folder-restorable-note')).toBeNull()

    const confirm = q<HTMLButtonElement>('delete-folder-confirm')
    expect(confirm.disabled).toBe(false)
    expect(confirm.textContent).toContain('Delete folder')
    expect(confirm.classList.contains('bg-danger-solid')).toBe(true)
    expect(document.activeElement).toBe(q('delete-folder-cancel'))
  })

  it('restorable empty folder offers 20s Undo toast that recreates directory on action', async () => {
    mockDeleteFolder
      .mockResolvedValueOnce(deletableManifest({ file_count: 0, dir_count: 0, restorable: true }))
      .mockResolvedValueOnce(deletableManifest({ file_count: 0, dir_count: 0, restorable: true, dry_run: false }))
    const wrapper = mountDialog()
    await settle()

    expect(maybeQ('delete-folder-restorable-note')).not.toBeNull()
    expect(maybeQ('delete-folder-permanent-warning')).toBeNull()

    q('delete-folder-confirm').click()
    await settle()

    expect(wrapper.emitted('deleted')).toEqual([[REL, true]])
    expect(wrapper.emitted('close')).toHaveLength(1)
    const toast = useToastStore(pinia).items.find((item) => item.actionLabel === 'Undo')
    expect(toast).toBeTruthy()
    expect(toast!.duration).toBe(20000)

    await toast!.onAction?.()
    await settle()
    expect(mockCreateFolder).toHaveBeenCalledWith(FOLDER)
  })

  it('multi-root folder lists per-root checkboxes, deletes checked copies, and offers Undo when all restorable', async () => {
    mockResolveFolder.mockResolvedValueOnce({
      success: true,
      candidates: [
        { folder_path: '/rootA/Shared', root: '/rootA', is_symlink: false },
        { folder_path: '/rootB/Shared', root: '/rootB', is_symlink: false },
        { folder_path: '/link/Shared', root: '/link', is_symlink: true },
      ],
    })
    mockDeleteFolder.mockImplementation(async (absPath: string, dryRun: boolean) => {
      if (dryRun) {
        if (absPath.startsWith('/rootB/')) {
          return {
            success: false,
            code: 'not_empty',
            error: 'not empty',
            model_count: 2,
            manifest: { model_count: 2, excluded_model_count: 0 },
          }
        }
        return deletableManifest({ file_count: 0, dir_count: 0, restorable: true, folder_path: absPath })
      }
      return deletableManifest({ file_count: 0, dir_count: 0, restorable: true, dry_run: false, folder_path: absPath })
    })

    const wrapper = mountDialog({ folderRel: 'Shared' })
    await settle()
    await settle()

    const rows = document.body.querySelectorAll<HTMLElement>('[data-testid="delete-folder-root-row"]')
    expect(rows).toHaveLength(3)
    const checkboxes = Array.from(document.body.querySelectorAll<HTMLInputElement>('[data-testid="delete-folder-root-row"] input'))
    expect(checkboxes[0]!.disabled).toBe(false)
    expect(checkboxes[0]!.checked).toBe(true)
    expect(checkboxes[1]!.disabled).toBe(true)
    expect(checkboxes[1]!.checked).toBe(false)
    expect(checkboxes[2]!.disabled).toBe(true)
    expect(maybeQ('delete-folder-kept-note')).toBeNull()

    // Only checked deletable copy A is deleted.
    const confirm = q<HTMLButtonElement>('delete-folder-confirm')
    expect(confirm.disabled).toBe(false)
    expect(confirm.textContent).toContain('Delete folder')
    confirm.click()
    await settle()

    expect(mockDeleteFolder).toHaveBeenCalledWith('/rootA/Shared', false)
    expect(mockDeleteFolder).not.toHaveBeenCalledWith('/rootB/Shared', false)
    expect(wrapper.emitted('deleted')).toEqual([['Shared', false]])
    const undoToast = useToastStore(pinia).items.find((item) => item.actionLabel === 'Undo')
    expect(undoToast).toBeTruthy()
    await undoToast!.onAction?.()
    expect(mockCreateFolder).toHaveBeenCalledWith('/rootA/Shared')
  })

  it('multi-root unchecking a copy shows kept note and confirm label counts checked folders', async () => {
    mockResolveFolder.mockResolvedValueOnce({
      success: true,
      candidates: [
        { folder_path: '/rootA/Shared', root: '/rootA', is_symlink: false },
        { folder_path: '/rootB/Shared', root: '/rootB', is_symlink: false },
      ],
    })
    mockDeleteFolder.mockImplementation(async (absPath: string) =>
      deletableManifest({ file_count: 0, dir_count: 0, restorable: true, folder_path: absPath }),
    )
    mountDialog({ folderRel: 'Shared' })
    await settle()
    await settle()

    expect(q('delete-folder-confirm').textContent).toContain('Delete 2 folders')
    const first = document.body.querySelector<HTMLInputElement>('[data-testid="delete-folder-root-row"] input')!
    first.click()
    await settle()
    expect(maybeQ('delete-folder-kept-note')).not.toBeNull()
    expect(q('delete-folder-confirm').textContent).toContain('Delete folder')
  })

  it('symlink-only folder shows dedicated notice and hides destructive confirm', async () => {
    mockResolveFolder.mockResolvedValueOnce({
      success: true,
      candidates: [{ folder_path: '/link/Shared', root: '/link', is_symlink: true }],
    })
    const wrapper = mountDialog({ folderRel: 'Shared' })
    await settle()

    expect(maybeQ('delete-folder-symlink-notice')).not.toBeNull()
    expect(maybeQ('delete-folder-confirm')).toBeNull()
    expect(mockDeleteFolder).not.toHaveBeenCalled()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('never cascades over models: not_empty hides confirm, shows counts and clickable Manage excluded action', async () => {
    mockDeleteFolder.mockResolvedValueOnce({
      success: false,
      code: 'not_empty',
      error: 'Folder still contains 3 model file(s), 2 of them excluded from the library',
      manifest: { model_count: 3, excluded_model_count: 2, file_count: 1, dir_count: 0, symlink_count: 0 },
    })
    const wrapper = mountDialog()
    await settle()
    const onExcluded = vi.fn()
    window.addEventListener('lm:open-excluded', onExcluded)

    expect(maybeQ('delete-folder-confirm')).toBeNull()
    expect(q('delete-folder-model-count').textContent?.trim()).toBe('3')
    expect(q('delete-folder-excluded-warning').textContent).toContain('Excluded model files inside: 2')
    q('delete-folder-manage-excluded').click()
    await settle()
    expect(onExcluded).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
    window.removeEventListener('lm:open-excluded', onExcluded)
  })

  it.each([
    { code: 'protected', error: 'This folder holds the recipe library and cannot be deleted from here', amber: false },
    { code: 'busy', error: 'A staged delete is still pending inside this folder; wait for the undo window to expire', amber: true },
    { code: undefined, error: 'The library root itself cannot be deleted', amber: false },
  ])('hides confirm on refusal code=$code error=$error', async ({ code, error }) => {
    mockDeleteFolder.mockResolvedValueOnce({
      success: false,
      ...(code ? { code } : {}),
      error,
    })
    const wrapper = mountDialog()
    await settle()

    expect(maybeQ('delete-folder-confirm')).toBeNull()
    const refusal = q('delete-folder-refusal')
    expect(refusal.textContent).toContain(error)
    expect(refusal.getAttribute('role')).toBe('alert')
    if (code === 'protected') expect(refusal.textContent).toContain('Protected folder')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('handles missing folder (0 candidates on disk) with Remove from list calling forgetModelFolder', async () => {
    mockResolveFolder.mockResolvedValueOnce({ success: true, candidates: [] })
    const wrapper = mountDialog()
    await settle()

    expect(q('delete-folder-missing-notice').textContent).toContain('Folder no longer exists on disk')
    const confirm = q<HTMLButtonElement>('delete-folder-confirm')
    expect(confirm.disabled).toBe(false)
    expect(confirm.textContent).toContain('Remove from list')

    confirm.click()
    await settle()

    expect(mockForgetFolder).toHaveBeenCalledWith(REL)
    expect(mockDeleteFolder).not.toHaveBeenCalledWith(expect.anything(), false)
    expect(wrapper.emitted('deleted')).toEqual([[REL, true]])
    expect(wrapper.emitted('close')).toHaveLength(1)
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
    expect(maybeQ('delete-folder-confirm')).toBeNull()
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

    resolveReal(deletableManifest({ success: true, dry_run: false, restorable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    await wrapper.setProps({ open: false })
    await settle()

    let resolveDry!: (value: DeleteFolderResultDto) => void
    mockDeleteFolder.mockImplementationOnce(
      () =>
        new Promise<DeleteFolderResultDto>((resolve) => {
          resolveDry = resolve
        }),
    )
    const wrapper2 = mountDialog({ folderRel: 'other/loading-folder' })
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
