import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import FolderTree from '@/components/FolderTree.vue'
import type { FolderNode } from '@/api/types'

const TREE: FolderNode[] = [
  {
    name: 'anime',
    path: 'anime',
    count: 4,
    children: [
      {
        name: 'style',
        path: 'anime/style',
        count: 2,
        children: [{ name: 'watercolor', path: 'anime/style/watercolor', count: 1, children: [] }],
      },
    ],
  },
  { name: 'realistic', path: 'realistic', count: 3, children: [] },
]

afterEach(() => {
  document.body.innerHTML = ''
})

describe('FolderTree shared presentational tree', () => {
  it('renders 29px rows with full-path tooltips, an in-flow root and expand/collapse caret', async () => {
    const wrapper = mount(FolderTree, {
      props: { nodes: TREE, expanded: new Set(['anime']), selectedPath: 'anime/style', rootLabel: 'Root folder' },
      attachTo: document.body,
    })
    const rootBtn = wrapper.get('[data-testid="folder-tree-root"]')
    expect(rootBtn.classes()).not.toContain('sticky')
    expect(rootBtn.attributes('title')).toBe('Root folder')

    const nodes = wrapper.findAll('[data-testid="folder-tree-node"]')
    expect(nodes).toHaveLength(3)
    expect(nodes[0].attributes('title')).toBe('anime')
    expect(nodes[0].element.closest('div')?.classList.contains('h-[29px]')).toBe(true)

    await wrapper.get('[data-testid="folder-tree-expand"]').trigger('click')
    expect(wrapper.emitted('update:expanded')?.at(-1)?.[0]).toEqual(new Set<string>())

    await nodes[0].trigger('click')
    expect(wrapper.emitted('select')?.at(-1)).toEqual(['anime'])
    wrapper.unmount()
  })

  it('expands ancestor folders and reveals nested paths via reveal()', async () => {
    const wrapper = mount(FolderTree, {
      props: { nodes: TREE, expanded: new Set<string>(), selectedPath: '' },
      attachTo: document.body,
    })
    expect(wrapper.findAll('[data-testid="folder-tree-node"]')).toHaveLength(2)

    ;(wrapper.vm as unknown as { reveal: (p: string) => void }).reveal('anime/style/watercolor')
    await wrapper.vm.$nextTick()
    const lastExpanded = wrapper.emitted('update:expanded')?.at(-1)?.[0] as Set<string>
    await wrapper.setProps({ expanded: lastExpanded, selectedPath: 'anime/style/watercolor' })
    expect(wrapper.findAll('[data-testid="folder-tree-node"]').map((n) => n.attributes('data-path'))).toContain(
      'anime/style/watercolor',
    )
    wrapper.unmount()
  })

  it('renders inline new-folder row inside tree and emits enter/cancel without leaking Escape', async () => {
    let windowEscape = 0
    const onWin = (e: KeyboardEvent) => {
      if (e.key === 'Escape') windowEscape += 1
    }
    window.addEventListener('keydown', onWin)

    const wrapper = mount(FolderTree, {
      props: {
        nodes: TREE,
        expanded: new Set(['anime']),
        newRowOpen: true,
        newRowParent: 'anime',
        newRowValue: 'draft',
      },
      attachTo: document.body,
    })
    await wrapper.vm.$nextTick()
    const row = wrapper.get('[data-testid="folder-tree-new-row"]')
    expect(row.element.parentElement?.getAttribute('data-testid')).toBe('shared-folder-tree')

    const input = wrapper.get('[data-testid="folder-tree-new-input"]')
    expect(input.attributes('aria-label')).toBeTruthy()
    await input.setValue('hello')
    expect(wrapper.emitted('update:newRowValue')?.at(-1)).toEqual(['hello'])

    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('submit-new-row')).toHaveLength(1)

    await input.trigger('keydown', { key: 'Escape', bubbles: true })
    expect(wrapper.emitted('cancel-new-row')).toHaveLength(1)
    expect(windowEscape).toBe(0)

    window.removeEventListener('keydown', onWin)
    wrapper.unmount()
  })

  it('places inline new row immediately after parent with icon column aligned to child folders', () => {
    const wrapper = mount(FolderTree, {
      props: {
        nodes: TREE,
        expanded: new Set(['anime']),
        selectedPath: 'anime',
        rootLabel: 'Root folder',
        newRowOpen: true,
        newRowParent: 'anime',
        newRowValue: '',
      },
      attachTo: document.body,
    })
    const newRow = wrapper.get('[data-testid="folder-tree-new-row"]').element as HTMLElement
    // Child folder icon column = wrapper (depth*16+4) + spacer/gap (24px) + button px-2 (8px) = depth*16 + 36px.
    expect(newRow.style.paddingLeft).toBe('52px')

    const container = wrapper.get('[data-testid="shared-folder-tree"]').element
    const childBlocks = Array.from(container.children).map((el) => el.getAttribute('data-testid') || el.tagName)
    const newIdx = childBlocks.indexOf('folder-tree-new-row')
    // The block right before new row is the parent node row wrapping [data-path="anime"].
    const prevEl = container.children[newIdx - 1]!
    expect(prevEl.querySelector('[data-testid="folder-tree-node"]')?.getAttribute('data-path')).toBe('anime')
    wrapper.unmount()
  })
})
