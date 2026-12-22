import type { QueryInput, RuntimeAdapter } from '@/runtime/adapter'
import { runtime } from '@/runtime/adapter'

export class ApiError extends Error {
  readonly status: number
  readonly body: unknown

  constructor(message: string, status: number, body?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

export interface RequestOptions {
  query?: QueryInput
  body?: unknown
  signal?: AbortSignal
  headers?: Record<string, string>
}

export interface HttpClient {
  get<T>(path: string, options?: RequestOptions): Promise<T>
  post<T>(path: string, options?: RequestOptions): Promise<T>
  put<T>(path: string, options?: RequestOptions): Promise<T>
  /** Multipart POST; the browser sets the boundary header itself. */
  postForm<T>(path: string, formData: FormData, options?: Omit<RequestOptions, 'body'>): Promise<T>
}

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

function errorMessageFrom(body: unknown, status: number, statusText: string): string {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>
    for (const key of ['error', 'message', 'detail']) {
      if (typeof record[key] === 'string' && record[key]) return record[key] as string
    }
  }
  return statusText ? `${status} ${statusText}` : `Request failed (${status})`
}

export function createHttpClient(
  adapter: RuntimeAdapter,
  fetchImpl: FetchLike = (input, init) => globalThis.fetch(input, init),
): HttpClient {
  async function request<T>(
    method: string,
    path: string,
    options: RequestOptions & { formData?: FormData } = {},
  ): Promise<T> {
    const url = adapter.url(path, options.query)
    const isForm = options.formData !== undefined
    const init: RequestInit = {
      method,
      signal: options.signal,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(options.body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    }
    if (isForm) init.body = options.formData
    else if (options.body !== undefined) init.body = JSON.stringify(options.body)

    let response: Response
    try {
      response = await fetchImpl(url, init)
    } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError') throw error
      throw new ApiError((error as Error)?.message || 'Network request failed', 0)
    }

    const text = await response.text()
    let parsed: unknown = undefined
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = text
      }
    }

    if (!response.ok) {
      throw new ApiError(errorMessageFrom(parsed, response.status, response.statusText), response.status, parsed)
    }
    return parsed as T
  }

  return {
    get: (path, options) => request('GET', path, options),
    post: (path, options) => request('POST', path, options),
    put: (path, options) => request('PUT', path, options),
    postForm: (path, formData, options) => request('POST', path, { ...options, formData }),
  }
}

export const http: HttpClient = createHttpClient(runtime)
