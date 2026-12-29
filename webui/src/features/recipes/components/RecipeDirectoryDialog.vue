<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowUp, Folder, HardDrive, LoaderCircle, X } from '@lucide/vue'
import { t } from '@/i18n'
import { browseRecipeDirectory } from '../recipeApi'
import type { RecipeDirectoryEntry } from '../recipeTypes'

const props = defineProps<{
  open: boolean
  initialPath?: string
}>()

const emit = defineEmits<{
  select: [path: string, includeSubfolders: boolean]
  close: []
}>()

const currentPath = ref('')
const parentPath = ref<string | null>(null)
const directories = ref<RecipeDirectoryEntry[]>([])
const imageCount = ref(0)
const loading = ref(false)
const error = ref('')
const includeSubfolders = ref(true)

async function load(path: string): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const res = await browseRecipeDirectory(path)
    currentPath.value = res.current_path || path
    parentPath.value = res.parent_path ?? null
    directories.value = Array.isArray(res.directories) ? res.directories : []
    imageCount.value = (res as { image_count?: number }).image_count ?? (res.image_files?.length || 0)
  } catch (err) {
    error.value = (err as Error)?.message || ''
  } finally {
    loading.value = false
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) void load(props.initialPath || '')
  },
  { immediate: true },
)

function onKeydown(event: KeyboardEvent): void {
  if (props.open && event.key === 'Escape') {
    event.stopPropagation()
    emit('close')
  }
}
onMounted(() => window.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[137] grid place-items-center p-4"
      style="background: var(--lm-overlay)"
      data-testid="recipe-dir-dialog-overlay"
      @pointerdown.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        :aria-label="t('webui.recipes.importWizard.directoryDialogTitle', {})"
        class="flex max-h-[85vh] w-[min(540px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-sheet text-ink shadow-2xl"
        data-testid="recipe-dir-dialog"
      >
        <div class="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 class="m-0 lm-t-h2 font-semibold text-ink-strong">{{ t('webui.recipes.importWizard.directoryDialogTitle', {}) }}</h2>
          <button type="button" class="rounded-md p-1 text-muted hover:bg-hover hover:text-ink" :aria-label="t('common.actions.close', {})" @click="emit('close')">
            <X :size="16" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>

        <div class="space-y-3 px-5 py-4">
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="grid size-8 flex-none place-items-center rounded-lg border border-line text-muted hover:bg-hover hover:text-ink disabled:opacity-40"
              :disabled="parentPath === null || loading"
              :aria-label="t('common.actions.back', {})"
              title=".."
              data-testid="recipe-dir-up"
              @click="parentPath !== null && load(parentPath)"
            >
              <ArrowUp :size="14" :stroke-width="1.8" aria-hidden="true" />
            </button>
            <code class="min-w-0 flex-1 break-all rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink" data-testid="recipe-dir-current-path">{{ currentPath || '/' }}</code>
          </div>

          <div class="min-h-[180px] max-h-[300px] overflow-y-auto rounded-xl border border-line p-1">
            <div v-if="loading" class="grid place-items-center py-10 text-xs text-muted">
              <LoaderCircle :size="16" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
            </div>
            <p v-else-if="!directories.length" class="m-0 px-2 py-6 text-center text-xs text-muted">
              {{ t('webui.recipes.importWizard.directoryEmpty', {}) }}
            </p>
            <button
              v-for="dir in directories"
              :key="dir.path"
              type="button"
              class="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-xs text-ink transition hover:bg-hover"
              :data-testid="`recipe-dir-entry-${dir.name}`"
              @click="load(dir.path)"
            >
              <Folder :size="14" :stroke-width="1.8" class="flex-none text-accent" aria-hidden="true" />
              <span class="truncate">{{ dir.name }}</span>
            </button>
          </div>

          <p v-if="error" class="m-0 text-xs text-danger" role="alert">{{ error }}</p>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3">
          <label class="flex cursor-pointer items-center gap-2 text-xs text-ink-soft">
            <input v-model="includeSubfolders" type="checkbox" class="size-3.5 accent-accent" data-testid="recipe-dir-recursive-check" />
            <span>{{ t('recipes.batchImport.recursive', {}) }}</span>
          </label>
          <div class="flex items-center gap-2">
            <span class="flex items-center gap-1 font-mono lm-t-micro text-muted">
              <HardDrive :size="12" :stroke-width="2" aria-hidden="true" />
              {{ imageCount }}
            </span>
            <button type="button" class="inline-flex h-9 items-center rounded-lg border border-line px-3.5 text-xs font-medium text-ink-soft hover:bg-hover" @click="emit('close')">
              {{ t('common.actions.cancel', {}) }}
            </button>
            <button
              type="button"
              class="inline-flex h-9 items-center rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
              :disabled="!currentPath"
              data-testid="recipe-dir-confirm"
              @click="emit('select', currentPath, includeSubfolders); emit('close')"
            >
              {{ t('webui.recipes.importWizard.directoryUseCurrent', {}) }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
