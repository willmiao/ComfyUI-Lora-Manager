import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const rpMocks = vi.hoisted(() => ({
  fetchWorkflowDocument: vi.fn(),
  sendWorkflowToComfy: vi.fn(),
  activateWildcard: vi.fn(),
  fetchWildcardEntryValues: vi.fn(),
}))
const clipboardMock = vi.hoisted(() => ({ copyText: vi.fn() }))

vi.mock('@/api/resourcePages', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/resourcePages')>()
  return { ...actual, ...rpMocks }
})
vi.mock('@/lib/clipboard', () => clipboardMock)

import WorkflowSummaryPanel from '@/features/detail/components/WorkflowSummaryPanel.vue'
import WildcardDetailPanel from '@/features/detail/components/WildcardDetailPanel.vue'
import { ResourcePageError } from '@/api/resourcePages'
import { resetI18n } from '../components/fixtures'

const wrappers: VueWrapper[] = []
async function settle() {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

beforeEach(() => {
  resetI18n()
  setActivePinia(createPinia())
  for (const fn of Object.values(rpMocks)) fn.mockReset()
  clipboardMock.copyText.mockReset().mockResolvedValue(undefined)
  rpMocks.sendWorkflowToComfy.mockResolvedValue({ success: true })
  rpMocks.fetchWorkflowDocument.mockResolvedValue({ nodes: [{ id: 1, type: 'KSampler' }], links: [] })
  rpMocks.fetchWildcardEntryValues.mockResolvedValue({ key: 'hair', values: ['long hair', 'short hair'], total: 2, offset: 0 })
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  document.body.innerHTML = ''
})

describe('WorkflowSummaryPanel', () => {
  it('renders node count, format and model references, copies workflow JSON and opens in ComfyUI', async () => {
    const w = mount(WorkflowSummaryPanel, {
      props: { filePath: '/wf/a.json', nodeCount: 12, workflowFormat: 'ui', modelRefs: ['sdxl.safetensors'], standalone: false },
      attachTo: document.body,
    })
    wrappers.push(w)
    expect(w.find('[data-testid="workflow-node-count"]').text()).toBe('12')
    expect(w.find('[data-testid="workflow-format"]').text()).toBe('ComfyUI UI')
    expect(w.findAll('[data-testid="workflow-model-ref"]').map((el) => el.text())).toEqual(['sdxl.safetensors'])

    await w.find('[data-testid="workflow-copy-json"]').trigger('click')
    await settle()
    expect(rpMocks.fetchWorkflowDocument).toHaveBeenCalledWith('/wf/a.json')
    expect(clipboardMock.copyText).toHaveBeenCalledWith(JSON.stringify({ nodes: [{ id: 1, type: 'KSampler' }], links: [] }))

    await w.find('[data-testid="workflow-open-in-comfy"]').trigger('click')
    await settle()
    expect(rpMocks.sendWorkflowToComfy).toHaveBeenCalledWith('/wf/a.json')
  })

  it('disables Open in ComfyUI in standalone mode', () => {
    const w = mount(WorkflowSummaryPanel, { props: { filePath: '/wf/a.json', standalone: true } })
    wrappers.push(w)
    expect((w.find('[data-testid="workflow-open-in-comfy"]').element as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('WildcardDetailPanel', () => {
  const baseModel = {
    active: false,
    activation_namespace: '',
    activation_aliases: {},
    entries: [
      { key: 'hair', effective_key: 'hair', values_count: 2 },
      { key: 'dress', effective_key: 'dress', values_count: 5 },
    ],
    entry_count: 2,
  }

  it('loads values for the first key, switches keys and copies __key__ reference', async () => {
    const w = mount(WildcardDetailPanel, { props: { filePath: '/wc/a.txt', model: baseModel } })
    wrappers.push(w)
    await settle()
    expect(w.findAll('[data-testid="wildcard-key-row"]').length).toBe(2)
    expect(rpMocks.fetchWildcardEntryValues).toHaveBeenCalledWith('/wc/a.txt', 'hair', 0, 200)
    expect(w.find('[data-testid="wildcard-reference-code"]').text()).toBe('__hair__')
    expect(w.find('[data-testid="wildcard-values-preview"]').text()).toContain('long hair')

    await w.findAll('[data-testid="wildcard-key-row"]')[1]!.trigger('click')
    await settle()
    expect(w.find('[data-testid="wildcard-reference-code"]').text()).toBe('__dress__')

    await w.find('[data-testid="wildcard-copy-reference"]').trigger('click')
    await settle()
    expect(clipboardMock.copyText).toHaveBeenCalledWith('__dress__')
  })

  it('saves activation settings with namespace and alias and shows conflict errors', async () => {
    rpMocks.activateWildcard.mockResolvedValueOnce({ success: true, resource: { ...baseModel, active: true } })
    const w = mount(WildcardDetailPanel, {
      props: {
        filePath: '/wc/single.txt',
        model: { ...baseModel, entries: [{ key: 'hair', values_count: 2 }] },
        settingsOpen: true,
      },
      attachTo: document.body,
    })
    wrappers.push(w)
    await settle()
    expect(document.body.querySelector('[data-testid="wildcard-settings-dialog"]')).toBeTruthy()
    const ns = document.body.querySelector<HTMLInputElement>('[data-testid="wildcard-namespace-input"]')!
    ns.value = 'Styles'
    ns.dispatchEvent(new Event('input', { bubbles: true }))
    const alias = document.body.querySelector<HTMLInputElement>('[data-testid="wildcard-alias-input"]')!
    alias.value = 'hairdo'
    alias.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(document.body.querySelector('[data-testid="wildcard-reference-preview"]')!.textContent).toBe('__styles/hairdo__')

    document.body.querySelector<HTMLButtonElement>('[data-testid="wildcard-settings-save"]')!.click()
    await settle()
    expect(rpMocks.activateWildcard).toHaveBeenCalledWith('/wc/single.txt', 'Styles', { hair: 'hairdo' })
    expect(w.emitted('resource-updated')).toHaveLength(1)
    expect(w.emitted('update:settingsOpen')?.at(-1)).toEqual([false])

    // Conflict path
    rpMocks.activateWildcard.mockRejectedValueOnce(
      new ResourcePageError('conflict', { payload: { conflicts: [{ key: 'hair', owners: [{ resource_id: '/other.txt' }] }] } }),
    )
    await w.setProps({ settingsOpen: true })
    await settle()
    document.body.querySelector<HTMLButtonElement>('[data-testid="wildcard-settings-save"]')!.click()
    await settle()
    expect(document.body.querySelector('[data-testid="wildcard-settings-error"]')?.textContent).toContain('/other.txt')
  })
})
