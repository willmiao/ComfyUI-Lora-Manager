import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import UpdateRecapDialog from '@/components/settings/UpdateRecapDialog.vue'
import { setI18nMessagesForTests } from '@/i18n'
import type { UpdateRecap } from '@/lib/updateRecap'
import enCatalog from '../../../locales/en.json'

function q<T extends HTMLElement = HTMLElement>(testid: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testid}"]`)
  if (!el) throw new Error('Missing testid ' + testid)
  return el
}

function exists(testid: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testid}"]`))
}

function makeRecap(overrides: Partial<UpdateRecap> = {}): UpdateRecap {
  return {
    channel: 'release',
    fromVersion: 'v1.3.4',
    toVersion: 'v1.4.0',
    githubUrl: 'https://github.com/willmiao/ComfyUI-Lora-Manager/releases/tag/v1.4.0',
    groups: [
      {
        version: 'v1.4.0',
        isLatest: true,
        nightly: false,
        dateText: '2026-12-20',
        items: ['**New** feature', 'Use `<lora:x>` syntax <script>window.__pwned=1</script>'],
      },
      {
        version: 'v1.3.5',
        isLatest: false,
        nightly: false,
        dateText: '2026-12-10',
        items: ['Stability fixes'],
      },
    ],
    createdAt: 123,
    ...overrides,
  }
}

let wrapper: VueWrapper | null = null

beforeEach(() => {
  document.body.innerHTML = ''
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('UpdateRecapDialog', () => {
  it('renders the updated version, release groups and safe inline markdown', async () => {
    wrapper = mount(UpdateRecapDialog, {
      props: { recap: makeRecap() },
      attachTo: document.body,
    })
    await flushPromises()

    expect(exists('update-recap-dialog')).toBe(true)
    expect(q('update-recap-channel').textContent).toBe('Release')
    expect(q('update-recap-version').textContent).toContain("You're now on")
    expect(q('update-recap-version').textContent).toContain('v1.4.0')
    const notes = q('update-recap-notes')
    expect(notes.querySelectorAll('section').length).toBe(2)
    expect(notes.textContent).toContain('Latest')
    expect(notes.querySelector('li strong')?.textContent).toBe('New')
    expect(notes.querySelector('script')).toBeNull()
    expect(notes.textContent).toContain('<lora:x>')
    expect((window as unknown as Record<string, unknown>).__pwned).toBeUndefined()
    expect(q<HTMLAnchorElement>('update-recap-github-link').href).toBe(
      'https://github.com/willmiao/ComfyUI-Lora-Manager/releases/tag/v1.4.0',
    )
    expect(document.activeElement).toBe(q('update-recap-dialog'))
  })

  it('shows the nightly channel badge and latest-main group header', async () => {
    wrapper = mount(UpdateRecapDialog, {
      props: {
        recap: makeRecap({
          channel: 'nightly',
          fromVersion: 'v1.3.4',
          toVersion: 'main-abc1234',
          githubUrl: 'https://github.com/willmiao/ComfyUI-Lora-Manager/compare/abc1234...def5678',
          groups: [{
            version: 'def5678',
            isLatest: false,
            nightly: true,
            dateText: '2026-12-28',
            items: ['fix: nightly fix'],
          }],
        }),
      },
      attachTo: document.body,
    })
    await flushPromises()

    expect(q('update-recap-channel').textContent).toBe('Nightly')
    expect(q('update-recap-group-0').textContent).toContain('Latest main · def5678')
    expect(q('update-recap-group-0').textContent).toContain('fix: nightly fix')
  })

  it('falls back to the no-changelog message when there are no notes', async () => {
    wrapper = mount(UpdateRecapDialog, {
      props: { recap: makeRecap({ groups: [] }) },
      attachTo: document.body,
    })
    await flushPromises()

    expect(exists('update-recap-empty')).toBe(true)
    expect(q('update-recap-empty').textContent).toContain('No detailed changelog available')
    expect(exists('update-recap-notes')).toBe(false)
  })

  it('emits close from the dismiss button and Escape', async () => {
    wrapper = mount(UpdateRecapDialog, {
      props: { recap: makeRecap() },
      attachTo: document.body,
    })
    await flushPromises()

    q('update-recap-dismiss').click()
    expect(wrapper.emitted('close')).toHaveLength(1)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(2)
  })
})
