import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import ModelRatingPopover from '@/features/library/components/ModelRatingPopover.vue'
import NodeSelectorPopover from '@/features/library/components/NodeSelectorPopover.vue'
import BulkTagsDialog from '@/features/library/components/BulkTagsDialog.vue'
import { setI18nMessagesForTests } from '@/i18n'

const wrappers: VueWrapper[] = []

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountRating(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(ModelRatingPopover, {
    attachTo: document.body,
    props: { open: true, x: 200, y: 220, currentLevel: null, ...props },
  })
  wrappers.push(wrapper)
  return wrapper
}

function mountNodeSelector(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(NodeSelectorPopover, {
    attachTo: document.body,
    props: {
      open: true,
      x: 100,
      y: 120,
      mode: 'append',
      nodes: [
        { key: 'n1', id: 12, title: 'LoRA Loader 1', comfyClass: 'LoraLoader' },
        { key: 'n2', id: 18, title: 'Power Lora Loader', comfyClass: 'PowerLoraLoader' },
      ],
      ...props,
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

function mountBulkTags(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(BulkTagsDialog, {
    attachTo: document.body,
    props: { open: true, count: 4, suggestions: ['anime', 'Scenic Shot'], ...props },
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

beforeEach(() => {
  setI18nMessagesForTests('en', {})
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  document.body.innerHTML = ''
})

describe('Batch 5: ModelRatingPopover', () => {
  it('renders Unrated (0) option, emits numeric 0 and close on click, and highlights when current is 0', async () => {
    const wrapper = mountRating({ ratings: [0, 0], subtitle: 'Multiple values' })
    await settle()

    const unrated = document.body.querySelector<HTMLElement>('[data-testid="model-rating-option"][data-level="0"]')!
    expect(unrated).toBeTruthy()
    expect(unrated.textContent?.trim()).toBe('Unrated (0)')
    expect(unrated.getAttribute('aria-checked')).toBe('true')
    expect(unrated.className).toContain('bg-accent-soft')
    expect(q('model-rating-subtitle').textContent).toContain('Current: Unrated')
    expect(q('model-rating-subtitle').textContent).not.toContain('Multiple values')

    unrated.click()
    await settle()
    expect(wrapper.emitted('select')).toEqual([[0]])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('shows Current label and ignores static Multiple values subtitle when ratings are all equal', async () => {
    const wrapper = mountRating({ ratings: [4, 4], subtitle: 'Multiple values' })
    await settle()
    expect(q('model-rating-subtitle').textContent).toContain('Current: R')
    expect(q('model-rating-subtitle').textContent).not.toContain('Multiple values')
    const checked = qAll('model-rating-option').filter((el) => el.getAttribute('aria-checked') === 'true')
    expect(checked.map((el) => el.dataset.level)).toEqual(['4'])

    // Non-option level values still agree -> not mixed.
    await wrapper.setProps({ ratings: [3, 3] })
    await settle()
    expect(q('model-rating-subtitle').textContent).toContain('Current:')
    expect(q('model-rating-subtitle').textContent).not.toContain('Multiple values')
  })

  it('shows Multiple values and highlights nothing when ratings are mixed', async () => {
    mountRating({ ratings: [2, 4], subtitle: 'Custom subtitle' })
    await settle()
    expect(q('model-rating-subtitle').textContent).toContain('Multiple values')
    expect(q('model-rating-subtitle').textContent).not.toContain('Custom subtitle')
    expect(qAll('model-rating-option').every((el) => el.getAttribute('aria-checked') === 'false')).toBe(true)
  })

  it('falls back to currentLevel and subtitle prop when ratings prop is omitted', async () => {
    mountRating({ currentLevel: 1, subtitle: 'Custom subtitle' })
    await settle()
    expect(q('model-rating-subtitle').textContent).toContain('Custom subtitle')
    const checked = qAll('model-rating-option').filter((el) => el.getAttribute('aria-checked') === 'true')
    expect(checked.map((el) => el.dataset.level)).toEqual(['1'])
  })

  it('emits close on window resize and nested scroll, not on closed popover, and swallows stale click', async () => {
    const wrapper = mountRating({ open: false })
    await settle()
    window.dispatchEvent(new Event('resize'))
    window.dispatchEvent(new Event('scroll'))
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.setProps({ open: true })
    await settle()
    window.dispatchEvent(new Event('resize'))
    expect(wrapper.emitted('close')).toHaveLength(1)

    // Simulate parent closing popover on close, then reopening for a scroll test.
    await wrapper.setProps({ open: false })
    await settle()
    await wrapper.setProps({ open: true })
    await settle()

    const nested = document.createElement('div')
    document.body.appendChild(nested)
    nested.dispatchEvent(new Event('scroll', { bubbles: true }))
    expect(wrapper.emitted('close')).toHaveLength(2)

    // A trailing click on the underlying trigger must be swallowed once.
    const trigger = document.createElement('button')
    const onTriggerClick = () => {
      void wrapper.setProps({ open: true })
    }
    trigger.addEventListener('click', onTriggerClick)
    document.body.appendChild(trigger)
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    expect(wrapper.emitted('open')).toBeUndefined()
    trigger.remove()
  })
})

describe('Batch 5: NodeSelectorPopover', () => {
  it('gives the exclude button data-node-action and includes it in Tab / Arrow focus cycle', async () => {
    mountNodeSelector()
    await settle()

    const excludes = qAll('node-selector-exclude')
    expect(excludes).toHaveLength(2)
    for (const btn of excludes) {
      expect(btn.getAttribute('data-node-action')).toBe('true')
    }

    const key = (k: string, shiftKey = false) =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }))

    // Initial focus is first row item; ArrowDown moves to its exclude button.
    key('ArrowDown')
    expect(document.activeElement).toBe(excludes[0])
    key('Tab')
    expect(document.activeElement?.getAttribute('data-testid')).toBe('node-selector-item')
    key('ArrowUp')
    expect(document.activeElement).toBe(excludes[0])
  })

  it('includes node class name in exclude aria-label/title and localizes Main graph', async () => {
    setI18nMessagesForTests('en', {
      webui: { detail: { mainGraph: 'Root graph' } },
    })
    const wrapper = mountNodeSelector()
    await settle()

    const ex = qAll('node-selector-exclude')[0]!
    expect(ex.getAttribute('aria-label')).toContain('LoraLoader')
    expect(ex.getAttribute('title')).toContain('LoraLoader')
    expect(qAll('node-selector-item')[0]!.textContent).not.toContain('Main graph')
    expect(qAll('node-selector-item')[0]!.textContent).toContain('Root graph')

    setI18nMessagesForTests('en', {})
    await wrapper.setProps({ x: 110 })
    await settle()
    expect(qAll('node-selector-item')[0]!.textContent).toContain('Main graph')
  })
})

describe('Batch 5: BulkTagsDialog', () => {
  it('renders localized summary and overlay token, lowercases chips, and uses 34px footer buttons', async () => {
    mountBulkTags()
    await settle()

    const summary = q('bulk-tags-summary')
    expect(summary.textContent?.trim()).toBe('4 model(s) · 0 tag(s)')
    expect(summary.className).not.toContain('uppercase')

    const overlay = q('bulk-tags-overlay')
    expect(overlay.className).toContain('bg-[var(--lm-overlay)]')
    expect(overlay.className).not.toContain('bg-[rgba(4,6,9,0.68)]')

    expect(q('bulk-tags-cancel').className).toContain('h-[34px]')
    expect(q('bulk-tags-submit').className).toContain('h-[34px]')

    const input = q<HTMLInputElement>('bulk-tags-input')
    input.value = '  Anime  '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()

    const longTag = 'A'.repeat(45)
    input.value = longTag
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()

    expect(qAll('bulk-tags-chip').map((el) => el.dataset.tag)).toEqual(['anime', longTag.toLowerCase()])
    expect(summary.textContent?.trim()).toBe('4 model(s) · 2 tag(s)')

    setI18nMessagesForTests('en', {
      webui: { bulk: { tagDialogSummary: '{count} selected / {tags} tags chosen' } },
    })
    await nextTick()
    expect(summary.textContent).toBe('4 selected / 2 tags chosen')
  })
})
