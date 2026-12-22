import { readStorage, writeStorage } from './theme'

export function readPreference(key: string, fallback: string): string {
  const value = readStorage(key)
  return value === null || value === undefined || value === '' ? fallback : String(value)
}

export function writePreference(key: string, value: string): void {
  writeStorage(key, value)
}

export function readBooleanPreference(key: string, fallback: boolean): boolean {
  const value = readStorage(key)
  if (value === null) return fallback
  return value === 'true' || value === '1'
}
