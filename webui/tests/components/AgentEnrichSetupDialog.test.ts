import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import AgentEnrichSetupDialog from '@/features/library/components/AgentEnrichSetupDialog.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AgentEnrichSetupDialog', () => {
  it('renders AI setup guidance and emits close, open-settings and recheck actions', async () => {
    const wrapper = mount(AgentEnrichSetupDialog, {
      props: { open: true, recheckFailed: true },
      attachTo: document.body,
    })
    expect(document.body.querySelector('[data-testid="agent-setup-dialog"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="agent-setup-recheck-failed"]')).not.toBeNull()

    ;(document.body.querySelector('[data-testid="agent-setup-open-settings"]') as HTMLButtonElement).click()
    ;(document.body.querySelector('[data-testid="agent-setup-recheck"]') as HTMLButtonElement).click()
    ;(document.body.querySelector('[data-testid="agent-setup-cancel"]') as HTMLButtonElement).click()

    expect(wrapper.emitted('open-settings')).toHaveLength(1)
    expect(wrapper.emitted('recheck')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('closes on Escape and stops propagation so underlying views do not react', async () => {
    const outer = { onKeydown: (e: KeyboardEvent) => { if (e.key === 'Escape') (outer as { hit?: boolean }).hit = true } }
    window.addEventListener('keydown', outer.onKeydown)
    const wrapper = mount(AgentEnrichSetupDialog, { props: { open: true }, attachTo: document.body })
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect((outer as { hit?: boolean }).hit).toBeUndefined()
    window.removeEventListener('keydown', outer.onKeydown)
    wrapper.unmount()
  })
})

it('shows Checking... (not Saving…) while busy and non-repeating recheck failure hint', () => {
  const wrapper = mount(AgentEnrichSetupDialog, {
    props: { open: true, busy: true, recheckFailed: true },
    attachTo: document.body,
  })
  const recheckBtn = document.body.querySelector('[data-testid="agent-setup-recheck"]') as HTMLButtonElement
  expect(recheckBtn.textContent).toBe('Checking...')
  expect(recheckBtn.textContent).not.toContain('Saving')
  const paragraphs = Array.from(document.body.querySelectorAll('[data-testid="agent-setup-dialog"] p')).map((p) => p.textContent?.trim())
  expect(new Set(paragraphs).size).toBe(paragraphs.length)
  wrapper.unmount()
})
