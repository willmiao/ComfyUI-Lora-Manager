import { formatBytes, formatCount } from './utils'

export interface DonutSegmentInput {
  key?: string
  label: string
  value: number
  color: string
  displayValue?: string
}

export interface DonutArc extends DonutSegmentInput {
  pct: number
  dasharray: string
  dashoffset: string
  circumference: number
}

export function computeDonutArcs(
  segments: DonutSegmentInput[],
  radius = 62,
  gapPx = 2.5,
): { arcs: DonutArc[]; total: number } {
  const positive = segments.filter((s) => Number.isFinite(s.value) && s.value > 0)
  const total = positive.reduce((sum, s) => sum + s.value, 0)
  const circumference = 2 * Math.PI * radius
  if (total <= 0) return { arcs: [], total: 0 }

  let offset = 0
  const arcs = positive.map((seg) => {
    const fraction = seg.value / total
    const len = fraction * circumference
    const visible = Math.max(0.5, len - (positive.length > 1 ? gapPx : 0))
    const dasharray = `${visible.toFixed(3)} ${(circumference - visible).toFixed(3)}`
    const dashoffset = `${(-offset).toFixed(3)}`
    offset += len
    return {
      ...seg,
      pct: fraction * 100,
      dasharray,
      dashoffset,
      circumference,
    }
  })
  return { arcs, total }
}

export interface ChartSeries {
  key: string
  name: string
  color: string
  values: number[]
}

export function niceCeil(maxValue: number, fallback = 4): number {
  if (!Number.isFinite(maxValue) || maxValue <= 0) return fallback
  const exp = Math.floor(Math.log10(maxValue))
  const base = Math.pow(10, exp)
  const ratio = maxValue / base
  let mult = 1
  if (ratio <= 1) mult = 1
  else if (ratio <= 2) mult = 2
  else if (ratio <= 2.5) mult = 2.5
  else if (ratio <= 5) mult = 5
  else mult = 10
  return mult * base
}

export function shortLabel(label: string, maxLen = 12): string {
  if (label.length <= maxLen) return label
  return `${label.slice(0, Math.max(1, maxLen - 1))}…`
}

export function shortDate(label: string): string {
  const m = /^\d{4}-(\d{2}-\d{2})$/.exec(label)
  return m ? m[1]! : label
}

export interface StackedRect {
  x: number
  y: number
  width: number
  height: number
  value: number
  color: string
  seriesName: string
  category: string
}

export function computeStackedBars(
  categories: string[],
  series: ChartSeries[],
  width = 760,
  height = 270,
): {
  rects: StackedRect[]
  ticks: { y: number; value: number }[]
  xLabels: { x: number; label: string; full: string }[]
} {
  const padL = 46
  const padR = 14
  const padT = 14
  const padB = 46
  const plotW = Math.max(10, width - padL - padR)
  const plotH = Math.max(10, height - padT - padB)
  const n = categories.length

  let maxRaw = 0
  for (let i = 0; i < n; i += 1) {
    const total = series.reduce((sum, s) => sum + Math.max(0, s.values[i] || 0), 0)
    if (total > maxRaw) maxRaw = total
  }
  const maxTotal = niceCeil(maxRaw, 4)
  const ticks = [0, 1, 2, 3, 4].map((i) => {
    const value = (maxTotal / 4) * i
    return { y: padT + plotH - (value / maxTotal) * plotH, value }
  })

  const rects: StackedRect[] = []
  const xLabels: { x: number; label: string; full: string }[] = []
  if (n > 0) {
    const band = plotW / n
    const barW = Math.min(46, Math.max(4, band * 0.62))
    for (let i = 0; i < n; i += 1) {
      const cx = padL + band * i + band / 2
      let cum = 0
      for (const s of series) {
        const val = Math.max(0, s.values[i] || 0)
        if (val <= 0) continue
        const h = (val / maxTotal) * plotH
        const y = padT + plotH - cum - h
        rects.push({
          x: Number((cx - barW / 2).toFixed(2)),
          y: Number(y.toFixed(2)),
          width: Number(barW.toFixed(2)),
          height: Number(Math.max(1, h).toFixed(2)),
          value: val,
          color: s.color,
          seriesName: s.name,
          category: categories[i]!,
        })
        cum += h
      }
      xLabels.push({ x: cx, label: shortLabel(categories[i]!, 11), full: categories[i]! })
    }
  }
  return { rects, ticks, xLabels }
}

export function computeLineChart(
  labels: string[],
  series: ChartSeries[],
  width = 760,
  height = 270,
): {
  series: { key: string; name: string; color: string; pathD: string; areaD: string; points: { x: number; y: number; value: number; index: number }[] }[]
  ticks: { y: number; value: number }[]
  xLabels: { x: number; label: string }[]
  baselineY: number
} {
  const padL = 46
  const padR = 20
  const padT = 16
  const padB = 40
  const plotW = Math.max(10, width - padL - padR)
  const plotH = Math.max(10, height - padT - padB)
  const baselineY = padT + plotH
  const n = labels.length

  let maxRaw = 0
  for (const s of series) {
    for (const v of s.values) {
      if (v > maxRaw) maxRaw = v
    }
  }
  const maxY = niceCeil(maxRaw, 4)
  const ticks = [0, 1, 2, 3, 4].map((i) => {
    const value = (maxY / 4) * i
    return { y: baselineY - (value / maxY) * plotH, value }
  })

  const xAt = (i: number): number => {
    if (n <= 1) return padL + plotW / 2
    return padL + (plotW * i) / (n - 1)
  }
  const yAt = (v: number): number => baselineY - (Math.max(0, v) / maxY) * plotH

  const outSeries = series.map((s) => {
    const points = labels.map((_, i) => ({
      x: Number(xAt(i).toFixed(2)),
      y: Number(yAt(s.values[i] || 0).toFixed(2)),
      value: s.values[i] || 0,
      index: i,
    }))
    const pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')
    const areaD =
      points.length > 0
        ? `${pathD} L ${points[points.length - 1]!.x} ${baselineY} L ${points[0]!.x} ${baselineY} Z`
        : ''
    return { key: s.key, name: s.name, color: s.color, pathD, areaD, points }
  })

  const xLabels: { x: number; label: string }[] = []
  if (n === 1) {
    xLabels.push({ x: xAt(0), label: shortDate(labels[0]!) })
  } else if (n > 1) {
    const count = Math.min(6, n)
    const used = new Set<number>()
    for (let k = 0; k < count; k += 1) {
      const idx = Math.round((k * (n - 1)) / (count - 1))
      if (used.has(idx)) continue
      used.add(idx)
      xLabels.push({ x: xAt(idx), label: shortDate(labels[idx]!) })
    }
  }

  return { series: outSeries, ticks, xLabels, baselineY }
}

export interface ScatterInput {
  id: string
  name: string
  size: number
  usageCount: number
  color: string
}

export interface ScatterDot extends ScatterInput {
  cx: number
  cy: number
  sizeLabel: string
}

export function computeScatterLayout(
  items: ScatterInput[],
  width = 720,
  height = 280,
): {
  dots: ScatterDot[]
  xTicks: { x: number; label: string }[]
  yTicks: { y: number; value: number }[]
} {
  const padL = 46
  const padR = 20
  const padT = 16
  const padB = 38
  const plotW = Math.max(10, width - padL - padR)
  const plotH = Math.max(10, height - padT - padB)

  const sizes = items.map((d) => Math.max(1, d.size))
  let minLog = sizes.length ? Math.log10(Math.min(...sizes)) : 0
  let maxLog = sizes.length ? Math.log10(Math.max(...sizes)) : 6
  if (maxLog - minLog < 0.5) {
    const mid = (maxLog + minLog) / 2
    minLog = Math.max(0, mid - 0.75)
    maxLog = mid + 0.75
  }

  let maxRawY = 0
  for (const d of items) if (d.usageCount > maxRawY) maxRawY = d.usageCount
  const maxY = niceCeil(maxRawY, 5)

  const xAt = (size: number): number => {
    const l = Math.log10(Math.max(1, size))
    return padL + ((l - minLog) / (maxLog - minLog)) * plotW
  }
  const yAt = (count: number): number => padT + plotH - (Math.max(0, count) / maxY) * plotH

  const dots: ScatterDot[] = items.map((d) => ({
    ...d,
    cx: Number(xAt(d.size).toFixed(2)),
    cy: Number(yAt(d.usageCount).toFixed(2)),
    sizeLabel: formatBytes(d.size),
  }))

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const logVal = minLog + (maxLog - minLog) * ratio
    const sizeVal = Math.pow(10, logVal)
    return { x: padL + plotW * ratio, label: formatBytes(sizeVal) }
  })
  const yTicks = [0, 1, 2, 3, 4].map((i) => {
    const value = (maxY / 4) * i
    return { y: yAt(value), value: Math.round(formatTickNumber(value)) }
  })

  return { dots, xTicks, yTicks }
}

function formatTickNumber(v: number): number {
  return Number.isInteger(v) ? v : Number(v.toFixed(1))
}

export interface HorizontalBarItem {
  key: string
  name: string
  sublabel?: string
  value: number
  color: string
}
