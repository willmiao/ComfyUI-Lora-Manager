export interface LicenseIconView {
  key: string
  icon: string
  label: string
  tone?: 'allowed' | 'denied'
}

type TranslateFn = (key: string, params: Record<string, unknown>, fallback: string) => string

function hasField(source: Record<string, unknown>, key: string): boolean {
  return source[key] !== undefined && source[key] !== null
}

function normalizeCommercialValues(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item ?? ''))
  if (value === true) return ['Image']
  if (value === false) return []
  if (typeof value === 'string') return value.split(',').map((part) => part.trim()).filter(Boolean)
  return []
}

function sanitizeCommercialValue(value: string): string {
  return value.toLowerCase().replace(/[\s_-]+/g, '').replace(/[^a-z]/g, '')
}

/**
 * Mirrors legacy ModelModal license icons: new permission set by default,
 * classic restriction-only icons when `use_new_license_icons` is false.
 */
export function buildLicenseIcons(
  license: Record<string, unknown> | null | undefined,
  useNewIcons = true,
  translate: TranslateFn = (_key, _params, fallback) => fallback,
): LicenseIconView[] {
  if (!license || typeof license !== 'object') return []

  if (!useNewIcons) {
    const icons: LicenseIconView[] = []
    if (hasField(license, 'allowNoCredit') && license.allowNoCredit === false) {
      icons.push({
        key: 'credit',
        icon: 'user-check.svg',
        label: translate('modals.model.license.creditRequired', {}, 'Creator credit required'),
      })
    }
    if (hasField(license, 'allowCommercialUse')) {
      const allowed = new Set(
        normalizeCommercialValues(license.allowCommercialUse).map(sanitizeCommercialValue),
      )
      if (allowed.has('sell')) {
        for (const key of ['rent', 'rentcivit', 'image']) allowed.add(key)
      }
      if (allowed.has('rent')) allowed.add('rentcivit')
      const classicCommercial = [
        { key: 'image', icon: 'photo-off.svg', labelKey: 'modals.model.license.noImageSell', fallback: 'No selling generated content' },
        { key: 'rentcivit', icon: 'brush-off.svg', labelKey: 'modals.model.license.noRentCivit', fallback: 'No Civitai generation' },
        { key: 'rent', icon: 'world-off.svg', labelKey: 'modals.model.license.noRent', fallback: 'No generation services' },
        { key: 'sell', icon: 'shopping-cart-off.svg', labelKey: 'modals.model.license.noSell', fallback: 'No selling models' },
      ]
      for (const item of classicCommercial) {
        if (!allowed.has(item.key)) {
          icons.push({ key: item.key, icon: item.icon, label: translate(item.labelKey, {}, item.fallback) })
        }
      }
    }
    if (hasField(license, 'allowDerivatives') && license.allowDerivatives === false) {
      icons.push({
        key: 'derivatives',
        icon: 'exchange-off.svg',
        label: translate('modals.model.license.noDerivatives', {}, 'No sharing merges'),
      })
    }
    if (hasField(license, 'allowDifferentLicense') && license.allowDifferentLicense === false) {
      icons.push({
        key: 'relicense',
        icon: 'rotate-2.svg',
        label: translate('modals.model.license.noReLicense', {}, 'Same permissions required'),
      })
    }
    return icons
  }

  const uses = normalizeCommercialValues(license.allowCommercialUse)
  const specs = [
    {
      key: 'commercial',
      icon: 'currency-dollar.svg',
      present: hasField(license, 'allowCommercialUse'),
      allowed: uses.includes('Image') || uses.includes('Sell'),
      labelAllowed: 'Commercial use allowed',
      labelDenied: 'No commercial use',
    },
    {
      key: 'genServices',
      icon: 'brush.svg',
      present: hasField(license, 'allowCommercialUse'),
      allowed: uses.includes('RentCivit') || uses.includes('Rent'),
      labelAllowed: 'Generation services allowed',
      labelDenied: 'No generation services',
    },
    {
      key: 'credit',
      icon: 'user.svg',
      present: hasField(license, 'allowNoCredit'),
      allowed: license.allowNoCredit === true,
      labelAllowed: 'No credit required',
      labelDenied: 'Creator credit required',
    },
    {
      key: 'derivatives',
      icon: 'git-merge.svg',
      present: hasField(license, 'allowDerivatives'),
      allowed: license.allowDerivatives === true,
      labelAllowed: 'Merges allowed',
      labelDenied: 'No merges allowed',
    },
    {
      key: 'relicense',
      icon: 'license.svg',
      present: hasField(license, 'allowDifferentLicense'),
      allowed: license.allowDifferentLicense === true,
      labelAllowed: 'Different permissions allowed on merges',
      labelDenied: 'Same permissions required on merges',
    },
  ]
  return specs
    .filter((item) => item.present)
    .map((item) => ({
      key: item.key,
      icon: item.icon,
      tone: item.allowed ? ('allowed' as const) : ('denied' as const),
      label: item.allowed
        ? translate(`modals.model.license.${item.key}Allowed`, {}, item.labelAllowed)
        : translate(`modals.model.license.${item.key}Denied`, {}, item.labelDenied),
    }))
}
