<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { Check, ChevronDown, Folder, FolderPlus, House, Search, X } from '@lucide/vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import {
  buildFolderTree,
  createModelFolder,
  fetchFolderIndex,
  fetchLoraRoots,
  fetchUnifiedFolderNodes,
} from '@/api/lora'
import type { FolderNode } from '@/api/types'
import { mergeExtraFoldersIntoTree, validateFolderLeafName } from '@/features/library/folderActions'
import { formatCount } from '@/lib/format'
import { i18nState, t } from '@/i18n'
import { useTriggerFocusRestore } from '@/lib/triggerFocus'
import { useLibraryRouteState } from '@/features/library/libraryQuery'
import { readStorage, writeStorage } from '@/runtime/theme'

/**
 * Folder navigation for narrow viewports where the left rail is hidden. It
 * shares the `loras/folder-index` query cache with the rail, so counts and
 * folder state stay identical between the two affordances.
 */
const { filters, setFolder, setRecursive } = useLibraryRouteState()
const queryClient = useQueryClient()
const open = ref(false)
const filterText = ref('')

const SHOW_EMPTY_STORAGE_KEY = 'loras_showEmptyFolders'
const storedShowEmpty = readStorage(SHOW_EMPTY_STORAGE_KEY)
const showEmptyFolders = ref(
  storedShowEmpty === null || storedShowEmpty === '' ? true : storedShowEmpty === 'true' || storedShowEmpty === '1',
)

const folderQuery = useQuery({
  queryKey: ['loras', 'folder-index'],
  queryFn: () => fetchFolderIndex(),
  staleTime: 60_000,
})

const unifiedTreeQuery = useQuery({
  queryKey: ['loras', 'unified-folder-tree'],
  queryFn: () => fetchUnifiedFolderNodes(),
  enabled: computed(() => open.value && showEmptyFolders.value),
  staleTime: 30_000,
})

interface FlatEntry {
  name: string
  path: string
  count: number
  depth: number
}

const entries = computed<FlatEntry[]>(() => {
  const root = folderQuery.data.value?.root
  const extras: string[] = []
  if (showEmptyFolders.value && Array.isArray(unifiedTreeQuery.data.value)) {
    const collect = (nodes: FolderNode[]) => {
      for (const n of nodes) {
        extras.push(n.path)
        if (n.children?.length) collect(n.children)
      }
    }
    collect(unifiedTreeQuery.data.value)
  }
  const out: FlatEntry[] = [
    {
      name: t('sidebar.loraRoot', {}, 'LoRA root'),
      path: '',
      count: Number(root?.count) || 0,
      depth: 0,
    },
  ]
  const walk = (nodes: FolderNode[], depth: number) => {
    for (const node of nodes) {
      out.push({ name: node.name, path: node.path, count: node.count, depth })
      walk(node.children, depth + 1)
    }
  }
  walk(mergeExtraFoldersIntoTree(buildFolderTree(root), extras), 0)
  return out
})

const filteredEntries = computed(() => {
  const needle = filterText.value.trim().toLowerCase()
  if (!needle) return entries.value
  return entries.value.filter((entry) => entry.path.toLowerCase().includes(needle) || entry.name.toLowerCase().includes(needle))
})

const triggerLabel = computed(() => {
  if (!filters.value.folder) return t('webui.library.folders', {}, 'Folders')
  const parts = filters.value.folder.split('/')
  return parts[parts.length - 1] || t('webui.library.folders', {}, 'Folders')
})

function formatCountLocalized(value: number): string {
  return formatCount(value, i18nState.locale === 'en' ? 'en-US' : i18nState.locale)
}

function choose(path: string): void {
  void setFolder(path)
  open.value = false
  filterText.value = ''
}

function toggleShowEmptyFolders(): void {
  showEmptyFolders.value = !showEmptyFolders.value
  writeStorage(SHOW_EMPTY_STORAGE_KEY, String(showEmptyFolders.value))
}

function toggleRecursive(): void {
  void setRecursive(filters.value.recursive === false)
}

/* Inline New folder flow for narrow screens (top-level folder under a chosen root). */
const newFolderOpen = ref(false)
const newFolderName = ref('')
const newFolderRoot = ref('')
const newFolderBusy = ref(false)
const newFolderError = ref('')

const rootsQuery = useQuery({
  queryKey: ['loras', 'lora-roots'],
  queryFn: () => fetchLoraRoots(),
  enabled: computed(() => open.value && newFolderOpen.value),
  staleTime: 120_000,
})

watch(
  () => rootsQuery.data.value?.roots,
  (roots) => {
    if (!roots?.length) return
    if (!roots.includes(newFolderRoot.value)) newFolderRoot.value = roots[0] || ''
  },
  { immediate: true },
)

function toggleNewFolderForm(): void {
  newFolderOpen.value = !newFolderOpen.value
  newFolderError.value = ''
  if (newFolderOpen.value) {
    nextTick(() => document.querySelector<HTMLInputElement>('[data-testid="folder-picker-new-input"]')?.focus())
  }
}

async function submitNewFolder(): Promise<void> {
  if (newFolderBusy.value) return
  const leaf = newFolderName.value.trim()
  const nameErr = validateFolderLeafName(leaf)
  if (nameErr) {
    newFolderError.value = nameErr
    return
  }
  const root = newFolderRoot.value.replace(/[\\/]+$/, '')
  if (!root) {
    newFolderError.value = t('sidebar.createFolderResult.noRoot', {}, 'No model root is configured')
    return
  }
  newFolderBusy.value = true
  newFolderError.value = ''
  try {
    const absPath = `${root}/${leaf}`
    await createModelFolder(absPath)
    showEmptyFolders.value = true
    writeStorage(SHOW_EMPTY_STORAGE_KEY, 'true')
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['loras', 'folder-index'] }),
      queryClient.invalidateQueries({ queryKey: ['loras', 'unified-folder-tree'] }),
    ])
    newFolderName.value = ''
    newFolderOpen.value = false
    choose(leaf)
  } catch (error) {
    newFolderError.value = (error as Error)?.message || t('settings.directoryPicker.createError', {}, 'Failed to create folder')
  } finally {
    newFolderBusy.value = false
  }
}

const {
  triggerEl: pickerTriggerEl,
  onTriggerKeydown: onPickerTriggerKeydown,
  onTriggerPointerdown: onPickerTriggerPointerdown,
  onCloseAutoFocus: onPickerCloseAutoFocus,
} = useTriggerFocusRestore()
</script>

<template>
  <div class="folder-picker">
    <PopoverRoot v-model:open="open">
      <PopoverTrigger as-child>
        <button
          ref="pickerTriggerEl"
          type="button"
          @keydown="onPickerTriggerKeydown"
          @pointerdown="onPickerTriggerPointerdown"
          class="flex h-8 w-[148px] max-w-[200px] items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 lm-t-sm font-medium text-ink-soft transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent hover:bg-hover hover:text-ink data-[state=open]:border-accent-border data-[state=open]:bg-accent-soft"
          :aria-label="t('webui.library.folders', {}, 'Folders')"
          data-testid="folder-picker-trigger"
        >
          <Folder :size="13" :stroke-width="1.7" class="flex-none text-accent" aria-hidden="true" />
          <span class="min-w-0 truncate" :title="triggerLabel">{{ triggerLabel }}</span>
          <ChevronDown :size="11" :stroke-width="2" class="flex-none text-subtle" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent @close-auto-focus="onPickerCloseAutoFocus"
          side="bottom"
          align="start"
          :side-offset="8"
          :collision-padding="10"
          class="z-[70] w-[300px] rounded-xl border border-line-strong bg-surface p-2 shadow-[var(--lm-menu-shadow)]"
        >
          <div class="flex h-9 items-center gap-2 rounded-lg border border-line bg-[var(--lm-input)] px-2.5">
            <Search :size="12" :stroke-width="1.9" class="flex-none text-subtle" aria-hidden="true" />
            <input
              v-model="filterText"
              type="text"
              :placeholder="t('webui.library.filterFolders', {}, 'Filter folders…')"
              :aria-label="t('webui.library.filterFolders', {}, 'Filter folders')"
              class="h-full min-w-0 flex-1 bg-transparent lm-t-sm text-ink outline-none placeholder:text-faint"
              autocomplete="off"
              spellcheck="false"
            />
            <button
              v-if="filterText"
              type="button"
              class="grid size-5 flex-none place-items-center rounded text-subtle hover:bg-hover hover:text-ink"
              aria-label="Clear folder filter"
              @click="filterText = ''"
            >
              <X :size="11" :stroke-width="2" aria-hidden="true" />
            </button>
          </div>

          <div class="mt-1.5 flex items-center justify-between gap-2 px-1">
            <button
              type="button"
              role="menuitemcheckbox"
              :aria-checked="showEmptyFolders ? 'true' : 'false'"
              class="flex h-7 items-center gap-1.5 rounded-md px-1.5 lm-t-xs text-muted hover:bg-hover hover:text-ink"
              data-testid="folder-picker-empty-toggle"
              @click="toggleShowEmptyFolders"
            >
              <Check v-if="showEmptyFolders" :size="12" :stroke-width="2.2" class="text-accent" aria-hidden="true" />
              <span v-else class="size-3" aria-hidden="true" />
              {{ t('sidebar.showEmptyFolders', {}, 'Show empty folders') }}
            </button>
            <button
              type="button"
              :aria-expanded="newFolderOpen ? 'true' : 'false'"
              class="flex h-7 items-center gap-1 rounded-md px-1.5 lm-t-xs font-medium text-accent hover:bg-hover"
              data-testid="folder-picker-new-toggle"
              @click="toggleNewFolderForm"
            >
              <FolderPlus :size="12" :stroke-width="1.8" aria-hidden="true" />
              {{ t('sidebar.createFolder', {}, 'New folder') }}
            </button>
          </div>

          <div v-if="newFolderOpen" class="mt-1.5 rounded-lg border border-line bg-ground p-2">
            <select
              v-if="(rootsQuery.data.value?.roots?.length || 0) > 1"
              v-model="newFolderRoot"
              :aria-label="t('webui.folderOps.rootLabel', {}, 'Root')"
              class="mb-1.5 h-8 w-full rounded-md border border-line-strong bg-surface px-1.5 lm-t-xs font-mono text-ink outline-none focus:border-accent"
              data-testid="folder-picker-new-root-select"
            >
              <option v-for="r in rootsQuery.data.value?.roots || []" :key="r" :value="r">{{ r }}</option>
            </select>
            <div class="flex items-center gap-1.5">
              <input
                v-model="newFolderName"
                type="text"
                :placeholder="t('settings.directoryPicker.newFolderPlaceholder', {}, 'Folder name')"
                :aria-label="t('settings.directoryPicker.newFolderPlaceholder', {}, 'Folder name')"
                class="h-8 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 lm-t-xs text-ink outline-none focus:border-accent"
                data-testid="folder-picker-new-input"
                :disabled="newFolderBusy"
                @keydown.enter.prevent="submitNewFolder"
              />
              <button
                type="button"
                class="h-8 flex-none rounded-md bg-accent px-2.5 lm-t-xs font-semibold text-accent-ink hover:bg-accent-strong disabled:opacity-50"
                data-testid="folder-picker-new-submit"
                :disabled="newFolderBusy"
                @click="submitNewFolder"
              >
                {{ t('settings.directoryPicker.create', {}, 'Create') }}
              </button>
            </div>
            <p v-if="newFolderError" class="mt-1 text-xs text-danger" data-testid="folder-picker-new-error">{{ newFolderError }}</p>
          </div>

          <div class="mt-1.5 max-h-[min(52vh,320px)] overflow-y-auto">
            <div v-if="folderQuery.isPending.value" class="flex flex-col gap-1.5 p-1.5" aria-hidden="true">
              <div v-for="index in 6" :key="index" class="lm-skeleton h-[26px] rounded-md" />
            </div>
            <div v-else-if="folderQuery.isError.value" class="px-2 py-3 lm-t-xs text-danger">
              {{ t('sidebar.foldersFailed', {}, 'Folders unavailable') }}
            </div>
            <div v-else-if="filteredEntries.length === 0" class="px-2 py-3 lm-t-xs text-subtle">
              {{ t('webui.library.noMatchingFolders', {}, 'No folders match this filter.') }}
            </div>
            <div v-else class="flex flex-col gap-px" role="tree" aria-label="Folders">
              <button
                v-for="entry in filteredEntries"
                :key="entry.path || '__root__'"
                type="button"
                class="flex h-8 w-full items-center gap-2 rounded-[7px] pr-2 text-left lm-t-sm transition-colors"
                :class="filters.folder === entry.path ? 'bg-accent-soft font-medium text-ink-strong' : 'text-muted hover:bg-hover hover:text-ink'"
                :style="{ paddingLeft: `${8 + Math.min(entry.depth, 4) * 12}px` }"
                role="treeitem"
                :aria-selected="filters.folder === entry.path"
                @click="choose(entry.path)"
              >
                <component
                  :is="entry.path === '' ? House : Folder"
                  :size="13"
                  :stroke-width="1.7"
                  class="flex-none"
                  :class="filters.folder === entry.path ? 'text-accent' : 'text-faint'"
                  aria-hidden="true"
                />
                <span class="min-w-0 flex-1 truncate" :title="entry.path || entry.name">{{ entry.name }}</span>
                <span
                  class="flex-none font-mono lm-t-micro tabular-nums"
                  :class="filters.folder === entry.path ? 'text-accent' : 'text-faint'"
                >{{ formatCountLocalized(entry.count) }}</span>
                <Check
                  v-if="filters.folder === entry.path"
                  :size="12"
                  :stroke-width="2.2"
                  class="flex-none text-accent"
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          <div class="mt-1.5 border-t border-line pt-1.5">
            <button
              type="button"
              role="menuitemcheckbox"
              :aria-checked="filters.recursive !== false ? 'true' : 'false'"
              class="flex h-8 w-full items-center gap-1.5 rounded-md px-2 text-left lm-t-xs text-muted hover:bg-hover hover:text-ink"
              data-testid="folder-picker-recursive-toggle"
              @click="toggleRecursive"
            >
              <Check v-if="filters.recursive !== false" :size="12" :stroke-width="2.2" class="text-accent" aria-hidden="true" />
              <span v-else class="size-3" aria-hidden="true" />
              {{ t('sidebar.recursiveOn', {}, 'Include subfolders') }}
            </button>
          </div>
        </PopoverContent>
      </PopoverPortal>
    </PopoverRoot>
  </div>
</template>

<style scoped>
.folder-picker {
  display: none;
}

@media (max-width: 1119px) {
  .folder-picker {
    display: inline-flex;
  }
}
</style>
