import { afterEach, describe, expect, it, vi } from 'vitest'
import { openComfyUISettingsNative } from '@/lib/comfySettingsNavigation'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Object.defineProperty(window, 'opener', { value: null, configurable: true, writable: true })
})

describe('comfySettingsNavigation native bridge', () => {
  it('posts open message to same-origin opener and focuses it', async () => {
    const openerStub = {
      closed: false,
      location: { origin: window.location.origin },
      postMessage: vi.fn(),
      focus: vi.fn(),
    }
    vi.stubGlobal('opener', openerStub)
    Object.defineProperty(window, 'opener', { value: openerStub, configurable: true, writable: true })

    const res = await openComfyUISettingsNative(0)
    expect(res).toBe('opener')
    expect(openerStub.postMessage).toHaveBeenCalledWith({ type: 'lm:open-comfy-settings' }, window.location.origin)
    expect(openerStub.focus).toHaveBeenCalled()
  })

  it('falls back to opening ComfyUI root with lm_open_settings=1 when no tab responds', async () => {
    Object.defineProperty(window, 'opener', { value: null, configurable: true, writable: true })
    vi.stubGlobal('BroadcastChannel', undefined)
    const openMock = vi.spyOn(window, 'open').mockImplementation(() => ({ closed: false }) as Window)

    const res = await openComfyUISettingsNative(0)
    expect(res).toBe('new')
    expect(openMock).toHaveBeenCalledTimes(1)
    const url = String(openMock.mock.calls[0][0])
    expect(url).toContain('lm_open_settings=1')
    expect(openMock.mock.calls[0][1]).toBe('_blank')
  })
})
