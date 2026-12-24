import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import CreatorPickerPopover from '@/features/detail/components/CreatorPickerPopover.vue'
import {
  CREATOR_PICKER_LIMIT,
  CREATOR_SEARCH_DEBOUNCE_MS,
  creatorInitialOf,
  normalizeCreatorName,
  splitCreatorHighlight,
} from '@/features/detail/creator'
import { resetI18n } from '../components/fixtures'
import { useToastStore } from '@/stores/toasts'

const api = vi.hoisted(() => ({
  fetchCreators: vi.fn(),
  saveModelMetadata: vi.fn(),
}))

vi.mock('@/api/lora', () => api)

const FILE = '/models/loras/sample.safetensors'

describe('creator helpers and saveModelMetadata prefix', () => {
  it('normalizes creator names like classic CreatorPicker', () => {
    expect(normalizeCreatorName('  @Lykon  ')).toBe('Lykon')
    expect(normalizeCreatorName('@@@foo')).toBe('foo')
    expect(normalizeCreatorName('  miao\n  ai  ')).toBe('miao ai')
    expect(normalizeCreatorName('陈  画师')).toBe('陈 画师')
    expect(normalizeCreatorName('   ')).toBe('')
    expect(normalizeCreatorName(null)).toBe('')
  })

  it('computes initials and highlight slices safely', () => {
    expect(creatorInitialOf('lykon')).toBe('L')
    expect(creatorInitialOf('')).toBe('?')
    expect(splitCreatorHighlight('Lykon', 'lyk')).toEqual({ before: '', match: 'Lyk', after: 'on' })
    expect(splitCreatorHighlight('Lykon', 'zzz')).toEqual({ before: 'Lykon', match: '', after: '' })
    expect(splitCreatorHighlight('Lykon', '')).toEqual({ before: 'Lykon', match: '', after: '' })
  })

})

describe('CreatorPickerPopover', () => {
  const wrappers: VueWrapper[] = []
  let pinia: ReturnType<typeof createPinia>

  async function settle(): Promise<void> {
    await flushPromises()
    await nextTick()
    await flushPromises()
  }

  function mountPicker(props: Record<string, unknown> = {}) {
    const anchor = document.createElement('div')
    const trigger = document.createElement('button')
    trigger.type = 'button'
    trigger.setAttribute('data-testid', 'detail-edit-creator')
    trigger.textContent = 'Edit'
    anchor.appendChild(trigger)
    document.body.appendChild(anchor)
    trigger.focus()

    let wrapper!: VueWrapper
    wrapper = mount(CreatorPickerPopover, {
      props: {
        open: true,
        filePath: FILE,
        creator: null,
        modelTypePrefix: 'loras',
        anchorEl: anchor,
        'onUpdate:open': (value: boolean) => {
          void wrapper.setProps({ open: value })
        },
        ...props,
      },
      global: { plugins: [pinia] },
      attachTo: document.body,
    })
    wrappers.push(wrapper)
    return { wrapper, anchor, trigger }
  }

  function el<T extends HTMLElement = HTMLElement>(testId: string): T {
    const node = document.body.querySelector<T>(`[data-testid="${testId}"]`)
    if (!node) throw new Error(`Missing [data-testid="${testId}"]`)
    return node
  }

  beforeEach(() => {
    resetI18n()
    pinia = createPinia()
    setActivePinia(pinia)
    document.body.innerHTML = ''
    api.fetchCreators.mockReset().mockResolvedValue({ creators: [], total: 0, libraryTotal: 0 })
    api.saveModelMetadata.mockReset().mockResolvedValue({ success: true })
  })

  afterEach(() => {
    for (const wrapper of wrappers.splice(0)) wrapper.unmount()
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('fetches initial library creators on open and focuses the combobox input', async () => {
    api.fetchCreators.mockResolvedValue({
      creators: [
        { username: 'Lykon', model_count: 3, image: 'https://img/lykon.png' },
        { username: 'TheAlly', model_count: 1, image: null },
      ],
      total: 2,
      libraryTotal: 5,
    })
    mountPicker({ creator: { username: 'Lykon', image: 'https://img/lykon.png' } })
    await settle()

    expect(api.fetchCreators).toHaveBeenCalledWith('', CREATOR_PICKER_LIMIT)
    expect(document.activeElement).toBe(el('creator-picker-input'))
    expect(document.body.textContent).toContain('Lykon')
    expect(document.body.textContent).toContain('3 models')
    expect(document.body.textContent).toContain('TheAlly')
    expect(el('detail-creator-remove')).toBeTruthy()
  })

  it('debounces search with the normalized query and ignores stale responses', async () => {
    vi.useFakeTimers()
    const resolvers: Array<(v: unknown) => void> = []
    api.fetchCreators.mockImplementation(() => new Promise((resolve) => resolvers.push(resolve)))
    mountPicker()
    await nextTick()

    // initial immediate fetch is in flight (index 0); type into input
    const input = el<HTMLInputElement>('creator-picker-input')
    input.value = 'ly'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    input.value = 'lyk'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    expect(api.fetchCreators).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(CREATOR_SEARCH_DEBOUNCE_MS)
    expect(api.fetchCreators).toHaveBeenCalledTimes(2)
    expect(api.fetchCreators).toHaveBeenLastCalledWith('lyk', CREATOR_PICKER_LIMIT)

    // Resolve latest first, then stale initial: stale result must be dropped.
    resolvers[1]({ creators: [{ username: 'Lykon', model_count: 2 }], total: 1, libraryTotal: 1 })
    await vi.advanceTimersByTimeAsync(0)
    await nextTick()
    resolvers[0]({ creators: [{ username: 'StaleCreator', model_count: 99 }], total: 1, libraryTotal: 1 })
    await vi.advanceTimersByTimeAsync(0)
    await nextTick()
    await flushPromises()

    expect(document.body.textContent).toContain('Lykon')
    expect(document.body.textContent).not.toContain('StaleCreator')
  })

  it('selecting a library creator saves manual creator with its avatar and closes', async () => {
    api.fetchCreators.mockResolvedValue({
      creators: [{ username: 'Lykon', model_count: 4, image: 'https://img/lykon.png' }],
      total: 1,
      libraryTotal: 1,
    })
    const { wrapper } = mountPicker({ modelTypePrefix: 'checkpoints' })
    await settle()

    const option = document.body.querySelector<HTMLElement>('[role="option"][data-index="0"]')!
    option.click()
    await settle()

    expect(api.saveModelMetadata).toHaveBeenCalledWith(
      FILE,
      { civitai: { creator: { username: 'Lykon', image: 'https://img/lykon.png', source: 'manual' } } },
      'checkpoints',
    )
    expect(wrapper.emitted('saved')).toEqual([[{ username: 'Lykon', image: 'https://img/lykon.png' }]])
    expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false])
    expect(document.activeElement?.getAttribute('data-testid')).toBe('detail-edit-creator')
    expect(useToastStore().items.some((item) => item.message === 'Creator updated')).toBe(true)
  })

  it('creates a new creator from typed input normalizing @ and spaces and reusing known avatars', async () => {
    api.fetchCreators.mockResolvedValue({
      creators: [{ username: 'Lykon', model_count: 2, image: 'https://img/lykon.png' }],
      total: 1,
      libraryTotal: 3,
    })
    mountPicker()
    await settle()

    const input = el<HTMLInputElement>('creator-picker-input')
    input.value = '  @New   Artist '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    // Create row becomes index 0 while typing
    const createRow = el('creator-picker-create')
    expect(createRow.textContent).toContain('New Artist')
    createRow.click()
    await settle()

    expect(api.saveModelMetadata).toHaveBeenCalledWith(
      FILE,
      { civitai: { creator: { username: 'New Artist', image: null, source: 'manual' } } },
      'loras',
    )

  })

  it('typed name matching a known library creator case-insensitively reuses its avatar', async () => {
    api.fetchCreators.mockResolvedValue({
      creators: [{ username: 'Lykon', model_count: 2, image: 'https://img/lykon.png' }],
      total: 1,
      libraryTotal: 3,
    })
    mountPicker()
    await settle()

    const input = el<HTMLInputElement>('creator-picker-input')
    input.value = '@lykon'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()

    expect(api.saveModelMetadata).toHaveBeenCalledWith(
      FILE,
      { civitai: { creator: { username: 'Lykon', image: 'https://img/lykon.png', source: 'manual' } } },
      'loras',
    )
  })

  it('closes without saving when committing the current creator', async () => {
    api.fetchCreators.mockResolvedValue({
      creators: [{ username: 'lykon', model_count: 2, image: null }],
      total: 1,
      libraryTotal: 1,
    })
    const { wrapper } = mountPicker({ creator: { username: 'Lykon', image: null } })
    await settle()

    const option = document.body.querySelector<HTMLElement>('[role="option"][data-index="0"]')!
    option.click()
    await settle()

    expect(api.saveModelMetadata).not.toHaveBeenCalled()
    expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false])
  })

  it('removes creator with creator:null payload and info toast', async () => {
    const { wrapper } = mountPicker({ creator: { username: 'Lykon', image: 'x.png' } })
    await settle()

    el('detail-creator-remove').click()
    await settle()

    expect(api.saveModelMetadata).toHaveBeenCalledWith(
      FILE,
      { civitai: { creator: null } },
      'loras',
    )
    expect(wrapper.emitted('saved')).toEqual([[null]])
    expect(useToastStore().items.some((item) => item.message === 'Creator removed' && item.kind === 'info')).toBe(true)
  })

  it('rejects names longer than 64 characters inline without calling API', async () => {
    const { wrapper } = mountPicker()
    await settle()

    const input = el<HTMLInputElement>('creator-picker-input')
    input.value = 'x'.repeat(65)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()

    expect(api.saveModelMetadata).not.toHaveBeenCalled()
    expect(el('creator-picker-error').textContent).toContain('64')
    expect(wrapper.emitted('saved')).toBeUndefined()
  })

  it('keeps popover open with error message when save fails', async () => {
    api.saveModelMetadata.mockResolvedValue({ success: false, error: 'Disk is read-only' })
    const { wrapper } = mountPicker()
    await settle()

    const input = el<HTMLInputElement>('creator-picker-input')
    input.value = 'NewCreator'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()

    expect(document.querySelector('[data-testid="creator-picker-popover"]')).not.toBeNull()
    expect(wrapper.emitted('update:open')).toBeUndefined()
    expect(wrapper.emitted('saved')).toBeUndefined()
    expect(el('creator-picker-error').textContent).toContain('Disk is read-only')
  })

  it('shows load failure state and still lets user create a new name', async () => {
    api.fetchCreators.mockRejectedValue(new Error('network down'))
    mountPicker()
    await settle()

    expect(el('creator-picker-load-error')).toBeTruthy()
    const input = el<HTMLInputElement>('creator-picker-input')
    input.value = 'ManualOnly'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()

    expect(api.saveModelMetadata).toHaveBeenCalledWith(
      FILE,
      { civitai: { creator: { username: 'ManualOnly', image: null, source: 'manual' } } },
      'loras',
    )
  })

  it('supports keyboard navigation, combobox aria-activedescendant, and Escape without bubbling to document capture', async () => {
    api.fetchCreators.mockResolvedValue({
      creators: [
        { username: 'Alpha', model_count: 1 },
        { username: 'Beta', model_count: 2 },
      ],
      total: 2,
      libraryTotal: 2,
    })
    const docCaptureSpy = vi.fn()
    try {
      mountPicker()
      await settle()

      const input = el<HTMLInputElement>('creator-picker-input')
      expect(input.getAttribute('aria-activedescendant')).toBeNull()

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
      await nextTick()
      expect(input.getAttribute('aria-activedescendant')).toBe('lm-creator-option-0')

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
      await nextTick()
      expect(input.getAttribute('aria-activedescendant')).toBe('lm-creator-option-1')

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }))
      await nextTick()
      expect(input.getAttribute('aria-activedescendant')).toBe('lm-creator-option-0')

      // Attach capture listener only for Escape: our window-capture handler must stop it first.
      document.addEventListener('keydown', docCaptureSpy, true)
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await nextTick()
      await flushPromises()

      expect(docCaptureSpy).not.toHaveBeenCalled()
      expect(document.querySelector('[data-testid="creator-picker-popover"]')).toBeNull()
    } finally {
      document.removeEventListener('keydown', docCaptureSpy, true)
    }
  })

  it('closes on outside mousedown without stealing focus from clicked element', async () => {
    const outside = document.createElement('button')
    outside.textContent = 'Outside'
    document.body.appendChild(outside)
    mountPicker()
    await settle()

    outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await settle()
    expect(document.querySelector('[data-testid="creator-picker-popover"]')).toBeNull()

    // Clicking inside anchor (e.g. trigger) should not be handled as outside
    mountPicker()
    await settle()
    const secondAnchor = document.querySelectorAll('[data-testid="detail-edit-creator"]')[1]
    secondAnchor.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await nextTick()
    expect(document.querySelectorAll('[data-testid="creator-picker-popover"]').length).toBe(1)
  })
})
