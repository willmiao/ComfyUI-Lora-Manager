import { ref } from 'vue'
import { defineStore } from 'pinia'

export type ToastKind = 'success' | 'error' | 'info' | 'warning'

export interface ToastItem {
  id: number
  message: string
  kind: ToastKind
  actionLabel?: string
  onAction?: () => void | Promise<void>
}

export const useToastStore = defineStore('toasts', () => {
  const items = ref<ToastItem[]>([])
  let nextId = 1
  const timers = new Map<number, ReturnType<typeof setTimeout>>()

  function dismiss(id: number): void {
    items.value = items.value.filter((item) => item.id !== id)
    const timer = timers.get(id)
    if (timer) {
      clearTimeout(timer)
      timers.delete(id)
    }
  }

  function push(
    message: string,
    kind: ToastKind = 'info',
    duration = 3600,
    options: { actionLabel?: string; onAction?: () => void | Promise<void> } = {},
  ): number {
    const id = nextId++
    items.value = [...items.value, { id, message, kind, ...options }]
    if (duration > 0) {
      timers.set(
        id,
        setTimeout(() => dismiss(id), duration),
      )
    }
    return id
  }

  function success(
    message: string,
    options: { actionLabel?: string; onAction?: () => void | Promise<void>; duration?: number } = {},
  ): number {
    return push(message, 'success', options.duration ?? 3600, options)
  }

  function error(
    message: string,
    options: { actionLabel?: string; onAction?: () => void | Promise<void>; duration?: number } = {},
  ): number {
    return push(message, 'error', options.duration ?? 5200, options)
  }

  function warning(
    message: string,
    options: { actionLabel?: string; onAction?: () => void | Promise<void>; duration?: number } = {},
  ): number {
    return push(message, 'warning', options.duration ?? 4600, options)
  }

  function info(
    message: string,
    options: { actionLabel?: string; onAction?: () => void | Promise<void>; duration?: number } = {},
  ): number {
    return push(message, 'info', options.duration ?? 4000, options)
  }

  function clearAll(): void {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    items.value = []
  }

  return { items, push, success, error, warning, info, dismiss, clearAll }
})
