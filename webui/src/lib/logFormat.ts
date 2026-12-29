import type { RuntimeLogEntry } from '@/api/logs'

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0')
}

function localParts(date: Date): string {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  )
}

export function formatLogTime(tsSeconds: number): string {
  const date = new Date(tsSeconds * 1000)
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

export function formatLogLine(entry: RuntimeLogEntry): string {
  const stamp = `${localParts(new Date(entry.ts * 1000))}.${pad(new Date(entry.ts * 1000).getMilliseconds(), 3)}`
  return `${stamp} ${entry.level.padEnd(5)} [${entry.source}] ${entry.message}`
}

export function formatLogsForExport(entries: RuntimeLogEntry[]): string {
  if (!entries.length) return ''
  return `${entries.map(formatLogLine).join('\n')}\n`
}

export function levelBadgeClass(level: string): string {
  switch (level) {
    case 'INFO':
      return 'text-accent'
    case 'WARNING':
      return 'text-amber'
    case 'ERROR':
    case 'CRITICAL':
      return 'text-danger'
    default:
      return 'text-muted'
  }
}

export function buildLogDownloadFilename(now = new Date()): string {
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `lora-manager-logs-${stamp}.log`
}

export function downloadTextFile(text: string, filename: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
