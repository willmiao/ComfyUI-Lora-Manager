import { describe, expect, it } from 'vitest'
import { buildLicenseIcons } from '@/features/detail/licenseIcons'

describe('buildLicenseIcons', () => {
  it('renders the five explicit new permission states with green/red tones and skips missing fields', () => {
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

  it('legacy restriction-only mode expands Sell into broader commercial rights and uses exact icons', () => {
    const icons = buildLicenseIcons(
      {
        allowCommercialUse: ['Sell'],
        allowNoCredit: false,
        allowDerivatives: false,
        allowDifferentLicense: false,
      },
      false,
    )
    // Sell implies Image, Rent and RentCivit: no commercial restriction icons remain.
    expect(icons.map((i) => i.icon)).toEqual([
      'user-check.svg',
      'exchange-off.svg',
      'rotate-2.svg',
    ])
  })
})
