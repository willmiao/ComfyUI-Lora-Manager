export interface XY {
  x: number
  y: number
}

/** Monotone horizontal-tangent cubic path (no overshoot on flat/zero valleys). */
export function linePath(points: XY[]): string {
  if (!points.length) return ''
  const first = points[0]!
  let d = `M ${round1(first.x)} ${round1(first.y)}`
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    const cx = round1((a.x + b.x) / 2)
    d += ` C ${cx} ${round1(a.y)}, ${cx} ${round1(b.y)}, ${round1(b.x)} ${round1(b.y)}`
  }
  return d
}

export function areaPath(points: XY[], baselineY: number): string {
  if (!points.length) return ''
  const first = points[0]!
  const last = points[points.length - 1]!
  return `${linePath(points)} L ${round1(last.x)} ${round1(baselineY)} L ${round1(first.x)} ${round1(baselineY)} Z`
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

/** Nice integer y-axis ceiling with 3–5 grid intervals. */
export function niceAxisMax(rawMax: number, integerOnly = true): number[] {
  const val = Math.max(0, Number(rawMax) || 0)
  if (val <= 0) return integerOnly ? [0, 1, 2, 3, 4] : [0, 0.25, 0.5, 0.75, 1]
  const rough = val / 4
  const pow = integerOnly ? Math.max(1, Math.pow(10, Math.floor(Math.log10(Math.max(1, rough))))) : Math.pow(10, Math.floor(Math.log10(rough)))
  const candidates = integerOnly ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10]
  const steps = candidates.map((m) => m * pow)
  const step = steps.find((s) => s >= rough) ?? steps[steps.length - 1]!
  const intervals = Math.max(1, Math.ceil(val / step))
  const ticks: number[] = []
  for (let i = 0; i <= intervals; i++) ticks.push(Number((i * step).toFixed(6)))
  return ticks
}

/** Evenly spaced tick indices including first and last, never more than maxTicks. */
export function pickTickIndices(length: number, maxTicks = 7): number[] {
  if (length <= 0 || maxTicks < 2) return []
  if (length <= maxTicks) return Array.from({ length }, (_, i) => i)
  const out: number[] = []
  const steps = maxTicks - 1
  for (let i = 0; i < maxTicks; i++) {
    const idx = Math.round((i * (length - 1)) / steps)
    if (out[out.length - 1] !== idx) out.push(idx)
  }
  if (out[out.length - 1] !== length - 1) {
    out[out.length - 1] = length - 1
  }
  return out
}

function parseLocalDate(dateStr: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(d.getTime()) ? null : d
}

export function formatAxisDate(dateStr: string, locale?: string): string {
  const d = parseLocalDate(dateStr)
  if (!d) return dateStr
  return d.toLocaleDateString(locale || undefined, { month: 'short', day: 'numeric' })
}

export function formatDateTimeShort(tsSeconds: number | null | undefined, locale?: string): string {
  if (!tsSeconds) return '—'
  const d = new Date(tsSeconds * 1000)
  if (Number.isNaN(d.getTime())) return '—'
  const date = d.toLocaleDateString(locale || undefined, { month: 'short', day: 'numeric' })
  const time = d.toLocaleTimeString(locale || undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
  return `${date}, ${time}`
}

export function formatModifiedDate(tsSeconds: number, locale?: string): string {
  if (!tsSeconds) return '—'
  const d = new Date(tsSeconds * 1000)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString(locale || undefined, { month: 'short', day: 'numeric' })
}

export function formatLastUsed(
  lastUsed: string | null,
  labels: { today: string; yesterday: string },
  locale?: string,
): string {
  if (!lastUsed) return '—'
  const d = parseLocalDate(lastUsed)
  if (!d) return lastUsed
  const now = new Date()
  const todayLocal = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const diffDays = Math.round((todayLocal.getTime() - d.getTime()) / 86_400_000)
  if (diffDays === 0) return labels.today
  if (diffDays === 1) return labels.yesterday
  return d.toLocaleDateString(locale || undefined, { month: 'short', day: 'numeric' })
}

export function deltaPercent(current: number, previous: number): number | null {
  if (!previous || previous <= 0) return null
  return Math.round(((current - previous) / previous) * 100)
}

export function pluralize(count: number, singular: string, plural: string): string {
  return `${formatInt(count)} ${count === 1 ? singular : plural}`
}

export function formatInt(n: number): string {
  return new Intl.NumberFormat('en-US').format(Math.round(Number(n) || 0))
}

/** Build monotone-friendly points from series values. */
export function toPlotPoints(values: number[], x0: number, x1: number, baselineY: number, topY: number, maxVal: number): XY[] {
  if (!values.length) return []
  const spanX = x1 - x0
  const spanY = baselineY - topY
  const denom = maxVal > 0 ? maxVal : 1
  return values.map((v, i) => ({
    x: values.length === 1 ? (x0 + x1) / 2 : x0 + (spanX * i) / (values.length - 1),
    y: baselineY - (spanY * Math.max(0, v)) / denom,
  }))
}
