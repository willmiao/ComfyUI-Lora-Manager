import { http } from './http'

export interface SupportersData {
  specialThanks: string[]
  allSupporters: string[]
  totalCount: number
}

interface SupportersResponse {
  success?: boolean
  supporters?: {
    specialThanks?: unknown
    allSupporters?: unknown
    totalCount?: unknown
  }
}

function cleanNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

/** Fetch the curated supporter list from the backend. */
export async function fetchSupporters(): Promise<SupportersData> {
  const res = await http.get<SupportersResponse>('/api/lm/supporters')
  const raw = res?.supporters || {}
  const specialThanks = cleanNames(raw.specialThanks)
  const allSupporters = cleanNames(raw.allSupporters)
  const totalCount = typeof raw.totalCount === 'number' && Number.isFinite(raw.totalCount)
    ? raw.totalCount
    : specialThanks.length + allSupporters.length
  return { specialThanks, allSupporters, totalCount }
}
