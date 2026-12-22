import { ref } from 'vue'
import { defineStore } from 'pinia'

export type ToastKind = 'success' | 'error' | 'info' | 'warning'

export interface ToastItem {
  id: number
  message: string
  kind: ToastKind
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

  function push(message: string, kind: ToastKind = 'info', duration = 3600): number {
    const id = nextId++
    items.value = [...items.value, { id, message, kind }]
    if (duration > 0) {
      timers.set(
        id,
        setTimeout(() => dismiss(id), duration),
      )
    }
    return id
  }

  function success(message: string): number {
    return push(message, 'success')
  }

  function error(message: string): number {
    return push(message, 'error', 5200)
  }

  function warning(message: string): number {
    return push(message, 'warning', 4600)
  }

  function info(message: string): number {
    return push(message, 'info', 4000)
  }

  function clearAll(): void {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    items.value = []
  }

  return { items, push, success, error, warning, info, dismiss, clearAll }
})
