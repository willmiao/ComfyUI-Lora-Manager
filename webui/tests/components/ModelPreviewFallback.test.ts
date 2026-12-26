import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import ModelPreviewFallback from '@/components/ModelPreviewFallback.vue'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

const catalog = enCatalog as Record<string, unknown>

afterEach(() => {
  setI18nMessagesForTests('en', catalog, catalog)
})

describe('ModelPreviewFallback', () => {
  it('renders a theme-token inline fallback with the translated label and no bitmap img', () => {
    setI18nMessagesForTests('en', catalog, catalog)
    const wrapper = mount(ModelPreviewFallback)

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.attributes('data-fallback')).toBe('true')
    expect(wrapper.attributes('role')).toBe('img')
    expect(wrapper.attributes('aria-label')).toBe('No preview')
    expect(wrapper.get('.mpf-label').text()).toBe('No preview')
    expect(wrapper.find('svg').exists()).toBe(true)
    expect(wrapper.element.innerHTML).not.toContain('no-preview.png')
  })

  it('honours an explicit label override', () => {
    const wrapper = mount(ModelPreviewFallback, { props: { label: 'Custom empty state' } })
    expect(wrapper.get('.mpf-label').text()).toBe('Custom empty state')
    expect(wrapper.attributes('aria-label')).toBe('Custom empty state')
  })

  it('updates the label reactively when the active locale changes', async () => {
    setI18nMessagesForTests('en', catalog, catalog)
    const wrapper = mount(ModelPreviewFallback)
    expect(wrapper.get('.mpf-label').text()).toBe('No preview')

    setI18nMessagesForTests(
      'zh-CN',
      { modals: { model: { versions: { media: { placeholder: '无预览' } } } } },
      catalog,
    )
    await nextTick()
    expect(wrapper.get('.mpf-label').text()).toBe('无预览')
  })
})
