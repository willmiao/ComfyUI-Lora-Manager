import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ModelCard from '@/features/library/components/ModelCard.vue'
import type { LoraModel } from '@/api/types'
import { makeModel, makeSettings, resetI18n } from './fixtures'

const RECIPE_PROFILE = {
  sendKind: 'lora',
  copyKind: 'lora',
  wildcardActivation: false,
} as const

function mountRecipeCard(settingsOverrides = {}, props: Record<string, unknown> = {}) {
  const model = makeModel({
    model_name: 'Recipe Card',
    recipe_data: { id: 'r1', title: 'Recipe Card', base_model: 'SDXL 1.0', loras: [] },
  })
  const settings = makeSettings({ standalone_mode: false, ...settingsOverrides })
  const wrapper = mount(ModelCard, {
    props: {
      model,
      settings,
      apiPrefix: 'recipes',
      ...RECIPE_PROFILE,
      ...props,
    },
  })
  return { wrapper, model }
}

function pillTestIds(wrapper: ReturnType<typeof mount>) {
  return wrapper
    .get('[data-testid="card-hover-pill"]')
    .findAll('button')
    .map((btn) => btn.attributes('data-testid'))
}

beforeEach(() => resetI18n())
afterEach(() => resetI18n())

describe('ModelCard — recipe vs model hover pill parity', () => {
  it('renders favorite/share/send/copy in order on recipe cards without open-source or wildcard', () => {
    const { wrapper } = mountRecipeCard()
    expect(pillTestIds(wrapper)).toEqual([
      'card-favorite',
      'card-share',
      'card-send',
      'card-copy-syntax',
    ])
    expect(wrapper.find('[data-testid="card-open-source"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="card-wildcard-toggle"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="card-send"]').attributes('aria-label')).toBe('Send recipe')
    expect(wrapper.get('[data-testid="card-copy-syntax"]').attributes('title')).toBe('Copy recipe syntax')
    expect(wrapper.get('[data-testid="card-share"]').attributes('title')).toBe('Share')
    wrapper.unmount()
  })

  it('renders favorite/open-source/send/copy in order on model cards without share', () => {
    const model: LoraModel = makeModel()
    const wrapper = mount(ModelCard, {
      props: {
        model,
        settings: makeSettings({ standalone_mode: false }),
        apiPrefix: 'loras',
        sendKind: 'lora',
        copyKind: 'lora',
        wildcardActivation: false,
      },
    })
    expect(pillTestIds(wrapper)).toEqual([
      'card-favorite',
      'card-open-source',
      'card-send',
      'card-copy-syntax',
    ])
    expect(wrapper.find('[data-testid="card-share"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('disables recipe send in standalone mode and does not emit on click', async () => {
    const { wrapper } = mountRecipeCard({ standalone_mode: true })
    const send = wrapper.get('[data-testid="card-send"]')
    expect(send.attributes('disabled')).toBeDefined()
    expect(send.attributes('title')).toBe('Unavailable in standalone mode')
    await send.trigger('click')
    expect(wrapper.emitted('send-to-workflow')).toBeUndefined()
    wrapper.unmount()
  })

  it('emits send-to-workflow with shift modifier and keeps recipe aria-label in normal mode', async () => {
    const { wrapper, model } = mountRecipeCard()
    const send = wrapper.get('[data-testid="card-send"]')
    expect(send.attributes('aria-label')).toBe('Send recipe')
    expect(send.attributes('title')).toBe('Send Recipe to Workflow (Click: Append, Shift+Click: Replace)')

    await send.trigger('click')
    await send.trigger('click', { shiftKey: true })
    expect(wrapper.emitted('send-to-workflow')).toEqual([
      [model, { shiftKey: false }],
      [model, { shiftKey: true }],
    ])
    wrapper.unmount()
  })

  it('emits share-recipe, copy-syntax, and toggle-favorite from unified pill buttons', async () => {
    const { wrapper, model } = mountRecipeCard()
    await wrapper.get('[data-testid="card-share"]').trigger('click')
    await wrapper.get('[data-testid="card-copy-syntax"]').trigger('click')
    await wrapper.get('[data-testid="card-favorite"]').trigger('click')

    expect(wrapper.emitted('share-recipe')).toEqual([[model]])
    expect(wrapper.emitted('copy-syntax')).toEqual([[model]])
    expect(wrapper.emitted('toggle-favorite')).toEqual([[model]])
    wrapper.unmount()
  })
})
