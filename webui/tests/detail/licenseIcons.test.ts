import { describe, expect, it } from 'vitest'
import { buildLicenseIcons } from '@/features/detail/licenseIcons'

describe('buildLicenseIcons', () => {
  it('builds new permission icons with explicit states and omits missing fields', () => {
    const icons = buildLicenseIcons({
      allowCommercialUse: ['Image'],
      allowNoCredit: false,
      allowDerivatives: true,
      allowDifferentLicense: false,
    })
    expect(icons.map((i) => [i.key, i.tone])).toEqual([
      ['commercial', 'allowed'],
      ['genServices', 'denied'],
      ['credit', 'denied'],
      ['derivatives', 'allowed'],
      ['relicense', 'denied'],
    ])
    expect(buildLicenseIcons(null)).toEqual([])
  })

  it('classic mode expands Sell rights and renders only active restrictions', () => {
    const icons = buildLicenseIcons(
      {
        allowCommercialUse: ['Sell'],
        allowNoCredit: false,
        allowDerivatives: false,
        allowDifferentLicense: false,
      },
      false,
    )
    expect(icons.map((i) => i.icon)).toEqual(['user-check.svg', 'exchange-off.svg', 'rotate-2.svg'])
  })
})
