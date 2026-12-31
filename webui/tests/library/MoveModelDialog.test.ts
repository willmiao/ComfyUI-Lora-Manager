import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import enCatalog from '../../../locales/en.json'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import MoveModelDialog from '@/features/library/components/MoveModelDialog.vue'
import type { FolderNode } from '@/api/types'
import { resolveFolderOnDisk } from '@/api/lora'
import { setI18nMessagesForTests } from '@/i18n'

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  resolveFolderOnDisk: vi.fn(),
}))

const resolveFolderMock = vi.mocked(resolveFolderOnDisk)

const TREE: FolderNode[] = [
  {
    name: 'anime',
    path: 'anime',
    count: 5,
    children: [
      { name: 'style', path: 'anime/style', count: 2, children: [] },
      { name: 'lineart', path: 'anime/lineart', count: 3, children: [] },
    ],
  },
  { name: 'realistic', path: 'realistic', count: 7, children: [] },
]

let wrappers: VueWrapper[] = []

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountDialog(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(MoveModelDialog, {
    attachTo: document.body,
    props: {
      open: true,
      count: 1,
      roots: ['/data/loras', '/data/extra-loras'],
      tree: TREE,
      ...props,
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

function qAll(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

function nodeButton(path: string): HTMLButtonElement {
  const el = qAll('move-tree-node').find((item) => item.dataset.path === path)
  if (!el) throw new Error(`Missing tree node ${path}`)
  return el as HTMLButtonElement
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  resolveFolderMock.mockReset().mockImplementation(async () => ({ success: true, candidates: [] }))
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  wrappers = []
  document.body.innerHTML = ''
})

describe('MoveModelDialog', () => {
  it('selects the default root and resets selection when opened', async () => {
    const wrapper = mountDialog({ defaultRoot: '/data/extra-loras', open: false })
    await settle()
    expect(document.body.querySelector('[data-testid="move-model-dialog"]')).toBeNull()

    await wrapper.setProps({ open: true })
    await settle()
    expect(q<HTMLSelectElement>('move-root-select').value).toBe('/data/extra-loras')
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/extra-loras')

    // Unknown defaultRoot falls back to roots[0].
    await wrapper.setProps({ open: false, defaultRoot: '/unknown' })
    await wrapper.setProps({ open: true })
    await settle()
    expect(q<HTMLSelectElement>('move-root-select').value).toBe('/data/loras')
  })

  it('builds targetPath from nested tree selection and collapses/expands folders', async () => {
    mountDialog()
    await settle()

    // Folders start collapsed; expand the parent to reach a nested node.
    expect(qAll('move-tree-node').some((el) => el.dataset.path === 'anime/style')).toBe(false)
    qAll('move-tree-expand').find((el) => el.dataset.path === 'anime')?.click()
    await settle()
    const nested = nodeButton('anime/style')
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/loras')

    nested.click()
    await settle()
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/loras/anime/style')
    expect(nested.getAttribute('aria-pressed')).toBe('true')

    // Collapse top-level anime hides its children.
    const expandButtons = qAll('move-tree-expand')
    expect(expandButtons[0]?.dataset.path).toBe('anime')
    expandButtons[0]?.click()
    await settle()
    expect(qAll('move-tree-node').some((el) => el.dataset.path === 'anime/style')).toBe(false)

    ;(q('move-tree-root') as HTMLButtonElement).click()
    await settle()
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/loras')
  })

  it('useDefaultPath switch disables tree/new-folder, keeps root select enabled, and targets the root', async () => {
    const wrapper = mountDialog()
    await settle()
    expect(document.body.textContent).toContain('Use default path')
    expect(document.body.textContent).not.toContain('Move into the folder template under the selected root')
    expect(document.body.textContent).not.toContain('Ignore subfolder and move to model root')
    nodeButton('realistic').click()
    await settle()
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/loras/realistic')

    ;(q('move-use-default') as HTMLButtonElement).click()
    await settle()
    expect(q('move-use-default').getAttribute('aria-checked')).toBe('true')
    expect(q<HTMLSelectElement>('move-root-select').disabled).toBe(false)
    expect(q<HTMLButtonElement>('move-new-folder-toggle').disabled).toBe(true)
    expect(qAll('move-tree-node').every((el) => (el as HTMLButtonElement).disabled)).toBe(true)
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/loras')

    const rootSelect = q<HTMLSelectElement>('move-root-select')
    rootSelect.value = '/data/extra-loras'
    rootSelect.dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/extra-loras')

    ;(q('move-submit') as HTMLButtonElement).click()
    await settle()
    expect(wrapper.emitted('move')).toEqual([
      [{ targetPath: '/data/extra-loras', useDefaultPaths: true }],
    ])
  })

  it('keeps the user expansion state across tree refreshes', async () => {
    const wrapper = mountDialog()
    await settle()
    const visible = (path: string) => qAll('move-tree-node').some((el) => el.dataset.path === path)
    expect(visible('anime/style')).toBe(false)

    qAll('move-tree-expand').find((el) => el.dataset.path === 'anime')?.click()
    await settle()
    expect(visible('anime/style')).toBe(true)

    await wrapper.setProps({ tree: TREE.map((node) => ({ ...node })) })
    await settle()
    expect(visible('anime/style')).toBe(true)

    qAll('move-tree-expand').find((el) => el.dataset.path === 'anime')?.click()
    await settle()
    expect(visible('anime/style')).toBe(false)

    await wrapper.setProps({ tree: TREE.map((node) => ({ ...node })) })
    await settle()
    expect(visible('anime/style')).toBe(false)
  })

  it('reveals a newly created folder after the refreshed tree arrives', async () => {
    const scrollSpy = vi.fn()
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy
    try {
      const wrapper = mountDialog()
      await settle()
      qAll('move-tree-expand').find((el) => el.dataset.path === 'anime')?.click()
      await settle()
      nodeButton('anime/style').click()
      await settle()

      ;(q('move-new-folder-toggle') as HTMLButtonElement).click()
      await settle()
      const input = q<HTMLInputElement>('move-new-folder-input')
      input.value = 'watercolor'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await settle()
      ;(q('move-new-folder-create') as HTMLButtonElement).click()
      await settle()
      expect(wrapper.emitted('create-folder')).toEqual([['/data/loras/anime/style/watercolor']])

      await wrapper.setProps({ createBusy: true })
      await settle()
      const refreshed: FolderNode[] = TREE.map((node) =>
        node.path === 'anime'
          ? {
              ...node,
              children: node.children?.map((child) =>
                child.path === 'anime/style'
                  ? {
                      ...child,
                      children: [
                        ...(child.children || []),
                        { name: 'watercolor', path: 'anime/style/watercolor', count: 0, children: [] },
                      ],
                    }
                  : child,
              ),
            }
          : node,
      )
      await wrapper.setProps({ tree: refreshed, createBusy: false })
      await settle()
      await settle()

      const created = nodeButton('anime/style/watercolor')
      expect(created.getAttribute('aria-pressed')).toBe('true')
      expect(scrollSpy).toHaveBeenCalled()
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView
    }
  })

  it('remembers the Use Default Path choice across opens and shares the classic key', async () => {
    const wrapper = mountDialog({ open: false })
    await settle()
    await wrapper.setProps({ open: true })
    await settle()
    expect(q('move-use-default').getAttribute('aria-checked')).toBe('false')

    ;(q('move-use-default') as HTMLButtonElement).click()
    await settle()
    expect(q('move-use-default').getAttribute('aria-checked')).toBe('true')
    expect(localStorage.getItem('lora_manager_use_default_path_loras')).toBe('true')

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await settle()
    expect(q('move-use-default').getAttribute('aria-checked')).toBe('true')
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/loras')
  })

  it('applies a saved Use Default Path preference from the classic UI key', async () => {
    localStorage.setItem('lora_manager_use_default_path_loras', 'true')
    const wrapper = mountDialog({ open: false })
    await settle()
    await wrapper.setProps({ open: true })
    await settle()
    expect(q('move-use-default').getAttribute('aria-checked')).toBe('true')
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/loras')
    expect(qAll('move-tree-node').every((el) => (el as HTMLButtonElement).disabled)).toBe(true)
  })

  it('lets a saved off preference override the one-shot initial default', async () => {
    localStorage.setItem('lora_manager_use_default_path_loras', 'false')
    const wrapper = mountDialog({ useDefaultPathInitial: true })
    await settle()
    expect(q('move-use-default').getAttribute('aria-checked')).toBe('false')
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/loras')
  })

  it('resolves a unified tree folder on another root, ignores symlinks, and updates the Root select', async () => {
    resolveFolderMock.mockResolvedValueOnce({
      success: true,
      candidates: [
        { folder_path: '/data/loras/realistic', root: '/data/loras', is_symlink: true },
        { folder_path: '/data/extra-loras/realistic', root: '/data/extra-loras', is_symlink: false },
      ],
    })
    const wrapper = mountDialog()
    await settle()

    nodeButton('realistic').click()
    await settle()

    expect(resolveFolderMock).toHaveBeenCalledWith('realistic')
    expect(q<HTMLSelectElement>('move-root-select').value).toBe('/data/extra-loras')
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/extra-loras/realistic')
    expect(q<HTMLButtonElement>('move-submit').disabled).toBe(false)

    q('move-submit').click()
    await settle()
    expect(wrapper.emitted('move')).toEqual([
      [{ targetPath: '/data/extra-loras/realistic', useDefaultPaths: false }],
    ])
  })

  it('prefers the candidate under the current root when several non-symlink candidates exist', async () => {
    resolveFolderMock.mockResolvedValueOnce({
      success: true,
      candidates: [
        { folder_path: '/data/extra-loras/anime', root: '/data/extra-loras', is_symlink: false },
        { folder_path: '/data/loras/anime', root: '/data/loras', is_symlink: false },
      ],
    })
    mountDialog()
    await settle()

    nodeButton('anime').click()
    await settle()

    expect(q<HTMLSelectElement>('move-root-select').value).toBe('/data/loras')
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/loras/anime')
  })

  it('re-resolves on manual root change so the user-picked root wins when the folder exists there', async () => {
    resolveFolderMock
      .mockResolvedValueOnce({
        success: true,
        candidates: [{ folder_path: '/data/extra-loras/realistic', root: '/data/extra-loras' }],
      })
      .mockResolvedValueOnce({
        success: true,
        candidates: [
          { folder_path: '/data/extra-loras/realistic', root: '/data/extra-loras' },
          { folder_path: '/data/loras/realistic', root: '/data/loras' },
        ],
      })
    mountDialog()
    await settle()

    nodeButton('realistic').click()
    await settle()
    expect(q<HTMLSelectElement>('move-root-select').value).toBe('/data/extra-loras')
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/extra-loras/realistic')

    const rootSelect = q<HTMLSelectElement>('move-root-select')
    rootSelect.value = '/data/loras'
    rootSelect.dispatchEvent(new Event('change', { bubbles: true }))
    await settle()

    expect(resolveFolderMock).toHaveBeenCalledTimes(2)
    expect(q<HTMLSelectElement>('move-root-select').value).toBe('/data/loras')
    expect(q('move-target-preview').textContent?.trim()).toBe('/data/loras/realistic')
  })

  it('blocks Move while resolution is pending and ignores stale out-of-order responses', async () => {
    let resolveFirst!: (value: { success: boolean; candidates: Array<{ folder_path: string; root: string }> }) => void
    let resolveSecond!: (value: { success: boolean; candidates: Array<{ folder_path: string; root: string }> }) => void
    resolveFolderMock
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve }))

    const wrapper = mountDialog()
    await settle()
    nodeButton('anime').click()
    await nextTick()
    expect(q<HTMLButtonElement>('move-submit').disabled).toBe(true)
    q('move-submit').click()
    expect(wrapper.emitted('move')).toBeUndefined()

    nodeButton('realistic').click()
    await nextTick()
    resolveSecond({ success: true, candidates: [{ folder_path: '/data/extra-loras/realistic', root: '/data/extra-loras' }] })
    await settle()
    resolveFirst({ success: true, candidates: [{ folder_path: '/data/loras/anime', root: '/data/loras' }] })
    await settle()

    expect(q('move-target-preview').textContent?.trim()).toBe('/data/extra-loras/realistic')
    q('move-submit').click()
    await settle()
    expect(wrapper.emitted('move')).toEqual([
      [{ targetPath: '/data/extra-loras/realistic', useDefaultPaths: false }],
    ])
  })

  it('wraps destination preview at slash boundaries in a block-level code element', async () => {
    const longRoot = '/data/loras/very/long/directory/path'
    mountDialog({ roots: [longRoot], defaultRoot: longRoot })
    await settle()
    qAll('move-tree-expand').find((el) => el.dataset.path === 'anime')?.click()
    await settle()
    nodeButton('anime/style').click()
    await settle()

    const preview = q('move-target-preview')
    expect(preview.tagName.toLowerCase()).toBe('code')
    expect(preview.classList.contains('block')).toBe(true)
    expect(preview.classList.contains('break-words')).toBe(true)
    expect(preview.classList.contains('lm-t-label')).toBe(true)
    expect(preview.classList.contains('leading-relaxed')).toBe(true)
    expect(preview.classList.contains('break-all')).toBe(false)
    expect(preview.textContent?.trim()).toBe(`${longRoot}/anime/style`)

    const expectedPath = `${longRoot}/anime/style`
    const expectedBreaks = expectedPath.split('/').length - 1
    expect(preview.querySelectorAll('wbr')).toHaveLength(expectedBreaks)
  })

  it('validates new folder names and emits absolute paths without closing', async () => {
    const wrapper = mountDialog()
    await settle()
    qAll('move-tree-expand').find((el) => el.dataset.path === 'anime')?.click()
    await settle()
    nodeButton('anime/style').click()
    await settle()

    ;(q('move-new-folder-toggle') as HTMLButtonElement).click()
    await settle()

    const input = q<HTMLInputElement>('move-new-folder-input')
    input.value = 'bad/name'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    ;(q('move-new-folder-create') as HTMLButtonElement).click()
    await settle()

    expect(document.body.querySelector('[data-testid="move-new-folder-error"]')).not.toBeNull()
    expect(wrapper.emitted('create-folder')).toBeUndefined()

    input.value = ''
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    ;(q('move-new-folder-create') as HTMLButtonElement).click()
    await settle()
    expect(wrapper.emitted('create-folder')).toBeUndefined()

    input.value = '  watercolor  '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    ;(q('move-new-folder-create') as HTMLButtonElement).click()
    await settle()

    expect(wrapper.emitted('create-folder')).toEqual([['/data/loras/anime/style/watercolor']])
    // Draft and inline box stay open while create request is in flight.
    expect(document.body.querySelector('[data-testid="move-new-folder-input"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="move-new-folder-input"]')).toBeTruthy()
    const draftInput = document.querySelector<HTMLInputElement>('[data-testid="move-new-folder-input"]')!
    expect(draftInput.value.trim()).toBe('watercolor')

    // Failure keeps draft and surfaces inline error.
    await wrapper.setProps({ createBusy: true })
    await settle()
    await wrapper.setProps({ createBusy: false, createError: 'Permission denied' })
    await settle()
    expect(document.querySelector('[data-testid="move-new-folder-error"]')?.textContent).toContain('Permission denied')
    expect(document.querySelector<HTMLInputElement>('[data-testid="move-new-folder-input"]')?.value.trim()).toBe('watercolor')

    // Successful retry auto-selects the new folder path and closes inline input.
    await wrapper.setProps({ createError: '', createBusy: true })
    await settle()
    await wrapper.setProps({ createBusy: false })
    await settle()
    expect(document.querySelector('[data-testid="move-new-folder-input"]')).toBeNull()
    expect(document.querySelector('[data-testid="move-target-preview"]')?.textContent).toContain('anime/style/watercolor')
    expect(document.body.querySelector('[data-testid="move-model-dialog"]')).not.toBeNull()
  })

  it('emits move payload and stays open, blocks close paths while busy', async () => {
    const wrapper = mountDialog({ count: 3 })
    await settle()
    nodeButton('realistic').click()
    await settle()

    ;(q('move-submit') as HTMLButtonElement).click()
    await settle()
    expect(wrapper.emitted('move')).toEqual([
      [{ targetPath: '/data/loras/realistic', useDefaultPaths: false }],
    ])
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(document.body.querySelector('[data-testid="move-model-dialog"]')).not.toBeNull()

    await wrapper.setProps({ busy: true })
    await settle()
    expect(q<HTMLButtonElement>('move-submit').disabled).toBe(true)
    expect(q<HTMLButtonElement>('move-cancel').disabled).toBe(true)

    const parentKey = () => {}
    document.addEventListener('keydown', parentKey)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    q('move-model-overlay').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()
    document.removeEventListener('keydown', parentKey)

    await wrapper.setProps({ busy: false })
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})
