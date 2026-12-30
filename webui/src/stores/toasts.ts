import { ref } from 'vue'
import { defineStore } from 'pinia'

export type ToastKind = 'success' | 'error' | 'info' | 'warning'

export interface ToastPushOptions {
  actionLabel?: string
  onAction?: () => void | Promise<void>
  duration?: number
  /**
   * Stable operation key. Pushing another toast with the same key replaces the
   * previous one in place (same position, fresh countdown) instead of stacking,
   * so a completion message can supersede its "started" message.
   */
  key?: string
  /**
   * When true, the toast has an explicit fixed countdown: hover/focus never pauses
   * or extends it (e.g. backend Undo TTL) and the countdown progress bar is shown.
   */
  fixedDeadline?: boolean
}

export interface ToastItem {
  id: number
  message: string
  kind: ToastKind
  key?: string
  actionLabel?: string
  onAction?: () => void | Promise<void>
  fixedDeadline?: boolean
  /** Auto-dismiss lifetime in ms; 0 keeps the toast until dismissed manually. */
  duration: number
  remainingMs: number
  expiresAt: number
  paused: boolean
}

export const useToastStore = defineStore('toasts', () => {
  const items = ref<ToastItem[]>([])
  let nextId = 1
  const timers = new Map<number, ReturnType<typeof setTimeout>>()

  function clearTimer(id: number): void {
    const timer = timers.get(id)
    if (timer) {
      clearTimeout(timer)
      timers.delete(id)
    }
  }

  function dismiss(id: number): void {
    clearTimer(id)
    items.value = items.value.filter((item) => item.id !== id)
  }

  function schedule(id: number, delayMs: number): void {
    clearTimer(id)
    timers.set(
      id,
      setTimeout(() => dismiss(id), Math.max(0, delayMs)),
    )
  }

  function push(
    message: string,
    kind: ToastKind = 'info',
    duration = 3600,
    options: ToastPushOptions = {},
  ): number {
    const id = nextId++
    const ms = Math.max(0, duration)
    const item: ToastItem = {
      id,
      message,
      kind,
      ...options,
      duration: ms,
      remainingMs: ms,
      expiresAt: Date.now() + ms,
      paused: false,
    }
    const existingIndex = options.key
      ? items.value.findIndex((entry) => entry.key === options.key)
      : -1
    if (existingIndex >= 0) {
      clearTimer(items.value[existingIndex]!.id)
      const next = [...items.value]
      next.splice(existingIndex, 1, item)
      items.value = next
    } else {
      items.value = [...items.value, item]
    }
    if (ms > 0) schedule(id, ms)
    return id
  }

  /** Freeze the auto-dismiss countdown (e.g. while the pointer is over the toast). */
  function pause(id: number): void {
    const item = items.value.find((entry) => entry.id === id)
    if (!item || item.paused || item.duration <= 0 || item.fixedDeadline) return
    item.remainingMs = Math.max(0, item.expiresAt - Date.now())
    item.paused = true
    clearTimer(id)
  }

  function resume(id: number): void {
    const item = items.value.find((entry) => entry.id === id)
    if (!item || !item.paused) return
    item.paused = false
    if (item.remainingMs <= 0) {
      dismiss(id)
      return
    }
    item.expiresAt = Date.now() + item.remainingMs
    schedule(id, item.remainingMs)
  }

  function success(
    message: string,
    options: ToastPushOptions = {},
  ): number {
    return push(message, 'success', options.duration ?? 3600, options)
  }

  function error(
    message: string,
    options: ToastPushOptions = {},
  ): number {
    return push(message, 'error', options.duration ?? 5200, options)
  }

  function warning(
    message: string,
    options: ToastPushOptions = {},
  ): number {
    return push(message, 'warning', options.duration ?? 4600, options)
  }

  function info(
    message: string,
    options: ToastPushOptions = {},
  ): number {
    return push(message, 'info', options.duration ?? 4000, options)
  }

  function clearAll(): void {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    items.value = []
  }

  return { items, push, success, error, warning, info, dismiss, pause, resume, clearAll }
})
