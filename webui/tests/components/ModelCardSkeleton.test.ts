import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ModelCardSkeleton from '@/features/library/components/ModelCardSkeleton.vue'
import ModelCard from '@/features/library/components/ModelCard.vue'
import { makeModel, makeSettings } from './fixtures'

describe('ModelCardSkeleton', () => {
  it('renders a cover, a 12px title bar and a 14px meta row with shimmer', () => {
    const wrapper = mount(ModelCardSkeleton)
    const root = wrapper.get('[data-testid="model-card-skeleton"]')

    expect(root.attributes('aria-hidden')).toBe('true')
    expect(root.classes()).toEqual(
      expect.arrayContaining(['lm-card-skeleton', 'flex', 'flex-col', 'gap-[6px]']),
    )

    const cover = wrapper.get('[data-testid="skeleton-cover"]')
    expect(cover.classes()).toEqual(expect.arrayContaining(['lm-skeleton', 'aspect-[4/5]', 'rounded-xl']))

    const titleBar = wrapper.get('[data-testid="skeleton-title"]')
    expect(titleBar.classes()).toEqual(expect.arrayContaining(['lm-skeleton', 'h-[12px]']))
    expect(cover.element.contains(titleBar.element)).toBe(true)

    const metaRow = wrapper.get('[data-testid="skeleton-meta-row"]')
    expect(metaRow.classes()).toContain('h-[14px]')

    const metaBar = wrapper.get('[data-testid="skeleton-meta"]')
    expect(metaBar.classes()).toEqual(expect.arrayContaining(['lm-skeleton', 'h-[8px]']))
  })

  it('shares ModelCard’s outer footprint (4:5 cover + 6px gap + 14px meta)', () => {
    const skeleton = mount(ModelCardSkeleton)
    const card = mount(ModelCard, {
      props: { model: makeModel(), settings: makeSettings() },
    })

    const skeletonRoot = skeleton.get('[data-testid="model-card-skeleton"]')
    const cardRoot = card.get('[data-testid="model-card"]')
    for (const cls of ['flex', 'flex-col', 'gap-[6px]', 'min-w-0']) {
      expect(skeletonRoot.classes()).toContain(cls)
      expect(cardRoot.classes()).toContain(cls)
    }
    expect(skeleton.get('[data-testid="skeleton-cover"]').classes()).toContain('aspect-[4/5]')
    expect(card.get('[data-testid="card-cover"]').classes()).toContain('aspect-[4/5]')
    expect(skeleton.get('[data-testid="skeleton-meta-row"]').classes()).toContain('h-[14px]')
    expect(card.get('[data-testid="card-meta-row"]').classes()).toContain('h-[14px]')
  })

  it('is non-interactive and contains no buttons, links or text', () => {
    const wrapper = mount(ModelCardSkeleton)
    expect(wrapper.findAll('button, a, input, [tabindex]')).toHaveLength(0)
    expect(wrapper.text().trim()).toBe('')
  })
})
