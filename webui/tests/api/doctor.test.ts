import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  exportDoctorBundleZip,
  fetchDoctorDiagnostics,
  getClientAppVersion,
  repairDoctorCache,
  resolveDoctorFilenameConflicts,
  type DoctorDiagnosticsResponse,
} from '@/api/doctor'
import { getDoctorConsoleEntries, installDoctorConsoleCapture } from '@/lib/doctorConsole'
import type { HttpClient } from '@/api/http'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete document.body.dataset.appVersion
})

describe('Doctor API helpers', () => {
  it('passes clientVersion to diagnostics and checks success:false envelopes', async () => {
    document.body.dataset.appVersion = '1.3.4-shell'
    expect(getClientAppVersion()).toBe('1.3.4-shell')
    const client = {
      get: vi.fn().mockResolvedValue({ success: true, app_version: '1.3.4' }),
      post: vi.fn().mockResolvedValue({ success: false, error: 'repair rejected' }),
    } as unknown as HttpClient

    await fetchDoctorDiagnostics(client)
    expect(client.get).toHaveBeenCalledWith('/api/lm/doctor/diagnostics', { query: { clientVersion: '1.3.4-shell' } })

    await expect(repairDoctorCache(client)).rejects.toThrow('repair rejected')
    await expect(resolveDoctorFilenameConflicts(client)).rejects.toThrow('repair rejected')
  })

  it('exports diagnostics, summary, console logs and client context in the ZIP request', async () => {
    document.body.dataset.appVersion = '1.3.4-shell'
    window.__lmDoctorConsolePatched = false
    window.__lmDoctorConsoleEntries = []
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    installDoctorConsoleCapture()
    console.warn('doctor bundle probe', { code: 42 })
    expect(spy).toHaveBeenCalled()
    expect(getDoctorConsoleEntries().some((e) => e.message.includes('doctor bundle probe') && e.message.includes('42'))).toBe(true)

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:doctor-url')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => 'attachment; filename="lora-manager-doctor-test.zip"' },
      blob: async () => new Blob(['PK'], { type: 'application/zip' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const payload: DoctorDiagnosticsResponse = {
      success: true,
      summary: { status: 'warning', issue_count: 1, warning_count: 1, error_count: 0 },
      diagnostics: [{ id: 'ui_version', title: 'UI Version', status: 'warning', summary: 'Old bundle' }],
    }
    const name = await exportDoctorBundleZip(payload)

    expect(name).toBe('lora-manager-doctor-test.zip')
    expect(clickSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/api/lm/doctor/export-bundle')
    expect(init.method).toBe('POST')
    const body = JSON.parse(String(init.body))
    expect(body.summary).toEqual(payload.summary)
    expect(body.diagnostics).toEqual(payload.diagnostics)
    expect(body.frontend_logs.some((e: { message: string }) => e.message.includes('doctor bundle probe'))).toBe(true)
    expect(body.client_context.app_version).toBe('1.3.4-shell')
    expect(body.client_context.url).toContain('http')
  })
})
