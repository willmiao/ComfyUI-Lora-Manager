export interface DoctorConsoleEntry {
  level: string
  timestamp: string
  message: string
}

const MAX_CONSOLE_ENTRIES = 200

declare global {
  interface Window {
    __lmDoctorConsolePatched?: boolean
    __lmDoctorConsoleEntries?: DoctorConsoleEntry[]
  }
}

function stringifyConsoleArg(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.stack || value.message
  try {
    const json = JSON.stringify(value)
    return json === undefined ? String(value) : json
  } catch {
    return String(value)
  }
}

/** Install a bounded console ring buffer shared with the classic Doctor format. */
export function installDoctorConsoleCapture(): void {
  if (typeof window === 'undefined' || window.__lmDoctorConsolePatched) return

  window.__lmDoctorConsoleEntries = window.__lmDoctorConsoleEntries || []
  const entries = window.__lmDoctorConsoleEntries
  const levels = ['log', 'info', 'warn', 'error', 'debug'] as const

  for (const level of levels) {
    const original = console[level]?.bind(console)
    console[level] = (...args: unknown[]) => {
      entries.push({
        level,
        timestamp: new Date().toISOString(),
        message: args.map(stringifyConsoleArg).join(' '),
      })
      if (entries.length > MAX_CONSOLE_ENTRIES) {
        entries.splice(0, entries.length - MAX_CONSOLE_ENTRIES)
      }
      original?.(...args)
    }
  }

  window.__lmDoctorConsolePatched = true
}

export function getDoctorConsoleEntries(): DoctorConsoleEntry[] {
  if (typeof window === 'undefined') return []
  return (window.__lmDoctorConsoleEntries || []).slice()
}
