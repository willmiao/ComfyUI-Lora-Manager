import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import NodeSelectorPopover from '@/features/library/components/NodeSelectorPopover.vue'
import { setI18nMessagesForTests } from '@/i18n'

interface TestNode {
  key: string
  id: string | number
  title: string
  graphName?: string
  comfyClass?: string
  bgcolor?: string
  graph_id?: string | null
}

const NODES: TestNode[] = [
  { key: 'n1', id: 12, title: 'LoRA Loader 1', comfyClass: 'LoraLoader', bgcolor: '#FF8800', graphName: 'Scene A' },
  { key: 'n2', id: 18, title: 'Power Lora Loader', comfyClass: 'PowerLoraLoader' },
  { key: 'n3', id: '44a', title: 'Lora Loader Stack', comfyClass: 'LoraLoaderStack' },
]

const wrappers: VueWrapper[] = []

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountPopover(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(NodeSelectorPopover, {
    attachTo: document.body,
    props: {
      open: true,
      x: 100,
      y: 120,
      mode: 'append',
      nodes: NODES,
      ...props,
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing ${testId}`)
  return el
}

function qAll(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

function exists(testId: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testId}"]`))
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  document.body.innerHTML = ''
})

describe('NodeSelectorPopover', () => {
  it('renders Append/Replace headers, subtitle, node rows with swatch/id/graphName/title and exclude buttons', async () => {
    const wrapper = mountPopover()
    await settle()
    const pop = q('node-selector')
    expect(pop.className).toContain('z-[95]')
    expect(pop.className).toContain('w-[320px]')
    expect(q('node-selector-title').textContent?.trim()).toBe('Send to ComfyUI')
    expect(q('node-selector-mode-badge').textContent?.trim()).toBe('Append')
    expect(q('node-selector-mode-badge').className).toContain('bg-accent-soft')
    expect(q('node-selector-mode-badge').className).not.toContain('uppercase')
    expect(q('node-selector-mode-badge').className).not.toContain('font-mono')
    expect(q('node-selector-mode-badge').className).toContain('text-accent')
    expect(pop.textContent).not.toContain('Append LoRA')
    expect(pop.textContent).toContain('Select target node')
    expect(pop.textContent).toContain('3 compatible nodes')
    expect(pop.textContent).toContain('Send to all 3 nodes')
    expect(q('node-selector-send-all').className).toContain('bg-accent')
    expect(q('node-selector-send-all').className).toContain('text-accent-ink')
    expect(q('node-selector-backdrop').className).toContain('z-[94]')

    const items = qAll('node-selector-item')
    expect(items).toHaveLength(3)
    expect(items[0]!.className).toContain('min-h-[46px]')
    expect(items[0]!.textContent).toContain('#12')
    expect(items[0]!.textContent).toContain('Scene A · LoraLoader')
    expect(items[0]!.textContent).toContain('LoRA Loader 1')
    expect(items[1]!.textContent).toContain('Main graph · PowerLoraLoader')
    const swatch = items[0]!.querySelector<HTMLElement>('[data-testid="node-selector-bar"]')!
    expect(swatch.className).toContain('w-1')
    expect(swatch.className).toContain('h-5')
    expect(swatch.className).not.toContain('rounded-full ring-1')
    expect(swatch.style.backgroundColor).toBeTruthy()
    const defaultSwatch = items[1]!.querySelector<HTMLElement>('[data-testid="node-selector-bar"]')!
    expect(defaultSwatch.getAttribute('style')).toContain('background-color')

    const excludes = qAll('node-selector-exclude')
    expect(excludes).toHaveLength(3)
    expect(excludes[0]!.dataset.class).toBe('LoraLoader')
    expect(excludes[0]!.dataset.nodeAction).toBe('true')
    expect(excludes[0]!.getAttribute('aria-label')).toBe('Never suggest this node type (LoraLoader)')
    expect(excludes[0]!.getAttribute('title')).toBe('Never suggest this node type (LoraLoader)')

    await wrapper.setProps({ mode: 'replace' })
    await settle()
    expect(q('node-selector-mode-badge').textContent?.trim()).toBe('Replace')
    expect(q('node-selector').textContent).not.toContain('Replace LoRA')
  })

  it('prefers actionLabel override for header title and resolves translated badge/subtitle/footer labels', async () => {
    setI18nMessagesForTests('en', {
      uiHelpers: {
        nodeSelector: {
          append: 'Append custom',
          replace: 'Replace custom',
          selectTargetNode: 'Choose node',
          excludeNodeType: 'Exclude node type',
        },
      },
      modals: { model: { actions: { sendToWorkflow: 'Send custom title' } } },
      webui: { nodeSelector: { compatibleNodesCount: '{count} compatible custom', sendToAllCount: 'Send {count} now' } },
    })
    const wrapper = mountPopover({ actionLabel: 'Custom action' })
    await settle()
    expect(q('node-selector-title').textContent?.trim()).toBe('Custom action')
    expect(q('node-selector-mode-badge').textContent?.trim()).toBe('Append custom')

    await wrapper.setProps({ actionLabel: '', mode: 'replace' })
    await settle()
    expect(q('node-selector-title').textContent?.trim()).toBe('Send custom title')
    expect(q('node-selector-mode-badge').textContent?.trim()).toBe('Replace custom')
    expect(q('node-selector').textContent).toContain('Choose node')
    expect(q('node-selector').textContent).toContain('3 compatible custom')
    expect(q('node-selector-send-all').textContent).toContain('Send 3 now')
    expect(qAll('node-selector-exclude')[0]!.getAttribute('aria-label')).toBe('Exclude node type (LoraLoader)')
  })

  it('emits select with single row key and closes on row click; Send to All emits all keys', async () => {
    const wrapper = mountPopover()
    qAll('node-selector-item')[1]!.click()
    await settle()
    expect(wrapper.emitted('select')).toEqual([[['n2']]])
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.setProps({ open: false })
    await settle()
    await wrapper.setProps({ open: true })
    await settle()
    q('node-selector-send-all').click()
    await settle()
    expect(wrapper.emitted('select')![1]).toEqual([['n1', 'n2', 'n3']])
    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('respects canSendAll=false and emits exclude-class without closing on EyeOff click', async () => {
    const wrapper = mountPopover({ canSendAll: false })
    await settle()
    const sendAll = q<HTMLButtonElement>('node-selector-send-all')
    expect(sendAll.disabled).toBe(true)
    sendAll.click()
    await settle()
    expect(wrapper.emitted('select')).toBeUndefined()

    qAll('node-selector-exclude')[0]!.click()
    await settle()
    expect(wrapper.emitted('exclude-class')).toEqual([['LoraLoader']])
    expect(wrapper.emitted('select')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('roves focus with ArrowUp/ArrowDown over rows + exclude buttons + Send to All and activates with Enter; Escape closes', async () => {
    const wrapper = mountPopover()
    await settle()
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('node-selector-item')

    const key = (k: string) =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))

    key('ArrowDown')
    expect(document.activeElement?.getAttribute('data-testid')).toBe('node-selector-exclude')
    expect(document.activeElement?.getAttribute('data-class')).toBe('LoraLoader')
    key('ArrowDown')
    expect(document.activeElement?.getAttribute('data-key')).toBe('n2')
    key('ArrowDown')
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('node-selector-exclude')
    key('ArrowDown')
    expect(document.activeElement?.getAttribute('data-key')).toBe('n3')
    key('ArrowDown')
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('node-selector-exclude')
    key('ArrowDown')
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('node-selector-send-all')
    key('ArrowDown')
    expect(document.activeElement?.getAttribute('data-key')).toBe('n1')
    key('ArrowUp')
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('node-selector-send-all')

    key('ArrowDown')
    expect(document.activeElement?.getAttribute('data-key')).toBe('n1')
    key('Enter')
    await settle()
    expect(wrapper.emitted('select')).toEqual([[['n1']]])

    key('Escape')
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('closes only from its own backdrop pointerdown, restores focus on close, and renders nothing when closed', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    const wrapper = mountPopover({ open: false })
    await settle()
    expect(exists('node-selector')).toBe(false)

    await wrapper.setProps({ open: true })
    await settle()
    expect(exists('node-selector')).toBe(true)

    q('node-selector').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()

    q('node-selector-backdrop').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.setProps({ open: false })
    await settle()
    expect(exists('node-selector')).toBe(false)
    expect(document.activeElement).toBe(trigger)
    trigger.remove()
  })

  it('restores focus without :focus-visible for mouse-opened triggers and keeps it for keyboard-opened ones', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    const focusSpy = vi.spyOn(trigger, 'focus')
    const matchesSpy = vi.spyOn(trigger, 'matches').mockImplementation(() => false)

    const wrapper = mountPopover({ open: false })
    await settle()
    await wrapper.setProps({ open: true })
    await settle()
    focusSpy.mockClear()

    await wrapper.setProps({ open: false })
    await settle()
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true, focusVisible: false })

    matchesSpy.mockImplementation((selector: string) => selector === ':focus-visible')
    trigger.focus()
    await wrapper.setProps({ open: true })
    await settle()
    focusSpy.mockClear()
    await wrapper.setProps({ open: false })
    await settle()
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true, focusVisible: true })

    wrapper.unmount()
    trigger.remove()
  })
})
