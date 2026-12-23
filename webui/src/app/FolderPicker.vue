<script setup lang="ts">
import { computed, ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { Check, ChevronDown, Folder, House, Search, X } from '@lucide/vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { buildFolderTree, fetchFolderIndex } from '@/api/lora'
import type { FolderNode } from '@/api/types'
import { formatCount } from '@/lib/format'
import { i18nState, t } from '@/i18n'
import { useTriggerFocusRestore } from '@/lib/triggerFocus'
import { useLibraryRouteState } from '@/features/library/libraryQuery'

/**
 * Folder navigation for narrow viewports where the left rail is hidden. It
 * shares the `loras/folder-index` query cache with the rail, so counts and
 * folder state stay identical between the two affordances.
 */
const { filters, setFolder } = useLibraryRouteState()
const open = ref(false)
const filterText = ref('')

const folderQuery = useQuery({
  queryKey: ['loras', 'folder-index'],
  queryFn: () => fetchFolderIndex(),
  staleTime: 60_000,
})

interface FlatEntry {
  name: string
  path: string
  count: number
  depth: number
}

const entries = computed<FlatEntry[]>(() => {
  const root = folderQuery.data.value?.root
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
  walk(buildFolderTree(root), 0)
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
