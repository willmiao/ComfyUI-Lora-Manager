<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { useQueryClient } from '@tanstack/vue-query'
import AppHeader from '@/app/AppHeader.vue'
import FolderRail from '@/app/FolderRail.vue'
import ToastHost from '@/components/ToastHost.vue'
import TaskDock from '@/components/TaskDock.vue'
import { useUiStore } from '@/stores/ui'
import { useTaskStore, type TaskEntry } from '@/stores/tasks'
import { cancelCurrentLoraTask, stopExampleImagesSync } from '@/api/lora'
import { FetchProgressHub, classifyFetchProgress, isModelsChangedMessage } from '@/lib/wsProgress'
import { runtime } from '@/runtime/adapter'

const route = useRoute()
const ui = useUiStore()
const showLibraryChrome = computed(() => route.name === 'library')

let hub: FetchProgressHub | null = null
let unsubscribeHub: (() => void) | null = null
let modelsChangedTimer: ReturnType<typeof setTimeout> | null = null
const registeredCancelIds = new Set<string>()

onMounted(() => {
  ui.init()
  const tasks = useTaskStore()
  const queryClient = useQueryClient()
  hub = new FetchProgressHub({ url: runtime.wsUrl('/ws/fetch-progress') })
  unsubscribeHub = hub.onMessage((msg) => {
    if (isModelsChangedMessage(msg)) {
      if (modelsChangedTimer) clearTimeout(modelsChangedTimer)
      modelsChangedTimer = setTimeout(() => {
        modelsChangedTimer = null
        void queryClient.invalidateQueries({ queryKey: ['loras'] })
      }, 1200)
      return
    }
    const classified = classifyFetchProgress(msg)
    if (classified.kind === 'ignore') return
    const existing = tasks.items.find((item) => item.id === classified.taskId)
    const defaultKind = classified.kind === 'scan' ? 'scan' : classified.kind === 'examples' ? 'examples' : 'metadata'
    const defaultTitle =
      classified.kind === 'scan'
        ? 'Library scan'
        : classified.kind === 'examples'
          ? 'Example images sync'
          : 'Fetching metadata'
    const merged: TaskEntry = {
      id: classified.taskId,
      kind: defaultKind,
      title: defaultTitle,
      status: 'running',
      createdAt: existing?.createdAt ?? Date.now(),
      ...existing,
      ...classified.patch,
    }
    tasks.upsert(merged)
    if (!registeredCancelIds.has(merged.id)) {
      registeredCancelIds.add(merged.id)
      tasks.registerCancelHandler(merged.id, async () => {
        try {
          if (merged.kind === 'examples') await stopExampleImagesSync()
          else await cancelCurrentLoraTask()
        } catch {
          // Ignore cancel transport errors; status frame will settle the card.
        }
        tasks.patch(merged.id, { canCancel: false })
      })
    }
  })
  hub.start()
})

onBeforeUnmount(() => {
  if (modelsChangedTimer) clearTimeout(modelsChangedTimer)
  unsubscribeHub?.()
  unsubscribeHub = null
  hub?.stop()
  hub = null
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-ground font-sans text-ink">
    <a
      href="#library-main"
      class="sr-only z-[100] rounded-md bg-accent px-3 py-2 text-accent-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
    >
      Skip to library
    </a>
    <AppHeader />
    <div class="flex min-h-0 flex-1">
      <FolderRail v-if="showLibraryChrome" />
      <main id="library-main" class="flex min-h-0 min-w-0 flex-1 flex-col">
        <RouterView />
      </main>
    </div>
    <ToastHost />
    <TaskDock />
  </div>
</template>
