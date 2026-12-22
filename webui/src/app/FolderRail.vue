<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  House,
  Folder,
  FolderOpen,
  HeartPulse,
  LoaderCircle,
  RefreshCw,
  TriangleAlert,
} from '@lucide/vue'
import {
  PopoverContent,
  PopoverPortal,
  PopoverRoot,
  PopoverTrigger,
} from 'reka-ui'
import { buildFolderTree, fetchCollectionOverview, fetchFolderIndex, findFolder, folderAncestors, scanLoras } from '@/api/lora'
import type { FolderNode } from '@/api/types'
import { runtime } from '@/runtime/adapter'
import { formatCount, formatFileSize } from '@/lib/format'
import { t } from '@/i18n'
import { useLibraryRouteState } from '@/features/library/libraryQuery'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'

const { filters, setFolder } = useLibraryRouteState()
const toast = useToastStore()
const ui = useUiStore()
const queryClient = useQueryClient()

const folderQuery = useQuery({
  queryKey: ['loras', 'folder-index'],
  queryFn: () => fetchFolderIndex(),
  staleTime: 60_000,
})

const overviewQuery = useQuery({
  queryKey: ['stats', 'collection-overview'],
  queryFn: () => fetchCollectionOverview(),
  staleTime: 120_000,
  retry: 1,
})

const tree = computed<FolderNode[]>(() => buildFolderTree(folderQuery.data.value?.root))
const rootCount = computed(() => Number(folderQuery.data.value?.root?.count) || 0)
const overview = computed(() => overviewQuery.data.value?.data)

const expanded = ref<Set<string>>(new Set())

interface FlatFolder {
  node: FolderNode
  depth: number
  hasChildren: boolean
  isExpanded: boolean
}

const flatFolders = computed<FlatFolder[]>(() => {
  const out: FlatFolder[] = []
  const walk = (nodes: FolderNode[], depth: number) => {
    for (const node of nodes) {
      const isExpanded = expanded.value.has(node.path)
      out.push({ node, depth, hasChildren: node.children.length > 0, isExpanded })
      if (isExpanded && node.children.length) walk(node.children, depth + 1)
    }
  }
  walk(tree.value, 0)
  return out
})

function expandAncestors(path: string): void {
  if (!path) return
  const next = new Set(expanded.value)
  for (const ancestor of folderAncestors(path)) next.add(ancestor)
  expanded.value = next
}

watch(
  [() => filters.value.folder, tree, () => folderQuery.data.value],
  ([folder, nodes, response]) => {
    if (folder) expandAncestors(folder)
    // Validate a folder restored from localStorage / a shared link once the
    // real tree is known, then fall back to the root instead of showing an
    // empty grid with no visible selection.
    if (response && folder && nodes.length > 0 && !findFolder(nodes, folder)) {
      void setFolder('')
    }
  },
  { immediate: true },
)

function toggleExpanded(path: string): void {
  const next = new Set(expanded.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  expanded.value = next
}

function collapseAll(): void {
  expanded.value = new Set()
}

function selectFolder(path: string): void {
  if (path) expandAncestors(path)
  void setFolder(path)
}

const rescanMutation = useMutation({
  mutationFn: () => scanLoras({ fullRebuild: false }),
  onSuccess: async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['loras'] }),
      queryClient.invalidateQueries({ queryKey: ['stats'] }),
    ])
    toast.success(t('webui.library.refreshed', {}, 'Library refreshed.'))
  },
  onError: (error: unknown) => {
    toast.error(
      t('webui.library.refreshFailed', { message: (error as Error)?.message || '' }, 'Could not refresh the library.'),
    )
  },
})

const statusState = computed<'loading' | 'ready' | 'error'>(() => {
  // Folder data drives whether the library itself is usable; a failed totals
  // query only degrades the details popover and must not mark the library
  // unavailable while the grid is working.
  if (folderQuery.isError.value) return 'error'
  if (folderQuery.isPending.value) return 'loading'
  return 'ready'
})

const statusLabel = computed(() => {
  if (statusState.value === 'error') return t('sidebar.libraryStatus.error', {}, 'Library unavailable')
  if (statusState.value === 'loading') return t('sidebar.libraryStatus.loading', {}, 'Loading library')
  return t('sidebar.libraryStatus.ready', {}, 'Library ready')
})

const statusHref = computed(() => runtime.legacyUrl('/loras'))
const formatCountLocalized = (value: number) => formatCount(value, ui.settings.language === 'en' ? 'en-US' : undefined)
</script>

<template>
  <aside class="folder-rail flex h-full min-h-0 w-[232px] flex-none flex-col border-r border-line bg-rail px-3 pb-4 pt-[18px]" aria-label="Folders">
    <div class="flex flex-none items-center justify-between px-1.5 pb-3">
      <span class="font-mono text-[9.5px] font-medium uppercase tracking-[0.12em] text-subtle">
        {{ t('sidebar.foldersTitle', {}, 'FOLDERS') }}
      </span>
      <button
        type="button"
        class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
        :disabled="expanded.size === 0"
        :aria-label="t('sidebar.collapseAll', {}, 'Collapse all folders')"
        :title="t('sidebar.collapseAll', {}, 'Collapse all folders')"
        @click="collapseAll"
      >
        <ChevronsDownUp :size="14" :stroke-width="1.8" aria-hidden="true" />
      </button>
    </div>

    <!-- Root -->
    <button
      type="button"
      class="flex h-[34px] flex-none items-center gap-2 rounded-lg px-2 text-left text-[12.5px] font-semibold transition-colors"
      :class="
        filters.folder === ''
          ? 'bg-accent-soft text-ink-strong'
          : 'text-muted hover:bg-hover hover:text-ink'
      "
      :aria-current="filters.folder === '' ? 'page' : undefined"
      @click="selectFolder('')"
    >
      <House :size="15" :stroke-width="1.7" :class="filters.folder === '' ? 'text-accent' : 'text-subtle'" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate">{{ t('sidebar.loraRoot', {}, 'LoRA root') }}</span>
      <span
        v-if="!folderQuery.isPending.value"
        class="flex-none font-mono text-[9.5px] tabular-nums"
        :class="filters.folder === '' ? 'text-accent' : 'text-subtle'"
      >{{ formatCountLocalized(rootCount) }}</span>
    </button>

    <!-- Folder tree -->
    <div class="mt-2 min-h-0 flex-1 overflow-y-auto pr-0.5">
      <div v-if="folderQuery.isPending.value" class="flex flex-col gap-1.5 px-2 py-1" aria-hidden="true">
        <div v-for="index in 9" :key="index" class="lm-skeleton h-[22px] rounded-md" :style="{ width: `${78 - (index % 3) * 12}%` }" />
      </div>

      <div v-else-if="folderQuery.isError.value" class="mx-1 mt-1 rounded-lg border border-line px-3 py-3">
        <div class="flex items-center gap-1.5 text-[10px] text-danger">
          <TriangleAlert :size="12" :stroke-width="1.8" aria-hidden="true" />
          {{ t('sidebar.foldersFailed', {}, 'Folders unavailable') }}
        </div>
        <button
          type="button"
          class="mt-2 flex items-center gap-1.5 text-[10px] font-medium text-accent hover:text-accent-strong"
          @click="folderQuery.refetch()"
        >
          <RefreshCw :size="11" :stroke-width="1.8" aria-hidden="true" />
          {{ t('common.actions.retry', {}, 'Retry') }}
        </button>
      </div>

      <div v-else-if="flatFolders.length === 0" class="px-2 pt-1 text-[10px] leading-relaxed text-subtle">
        {{ t('sidebar.noFolders', {}, 'No subfolders yet.') }}
      </div>

      <div v-else class="flex flex-col gap-px" role="tree" aria-label="Folder tree">
        <div
          v-for="item in flatFolders"
          :key="item.node.path"
          class="group flex h-[29px] items-center rounded-[7px] pr-1 transition-colors"
          :class="filters.folder === item.node.path ? 'bg-accent-soft' : 'hover:bg-hover'"
          role="treeitem"
          :aria-expanded="item.hasChildren ? item.isExpanded : undefined"
          :aria-selected="filters.folder === item.node.path"
          :style="{ paddingLeft: `${Math.min(item.depth, 4) * 13 + 4}px` }"
        >
          <button
            v-if="item.hasChildren"
            type="button"
            class="grid size-5 flex-none place-items-center rounded text-subtle transition-colors hover:bg-active hover:text-ink"
            :aria-label="`${item.isExpanded ? 'Collapse' : 'Expand'} ${item.node.name}`"
            @click.stop="toggleExpanded(item.node.path)"
          >
            <component :is="item.isExpanded ? ChevronDown : ChevronRight" :size="12" :stroke-width="2" aria-hidden="true" />
          </button>
          <span v-else class="size-5 flex-none" aria-hidden="true" />
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-2 py-1 text-left text-[12px] transition-colors"
            :class="filters.folder === item.node.path ? 'font-medium text-ink-strong' : 'text-muted group-hover:text-ink'"
            :title="item.node.path"
            @click="selectFolder(item.node.path)"
          >
            <component
              :is="item.isExpanded && item.hasChildren ? FolderOpen : Folder"
              :size="14"
              :stroke-width="1.6"
              class="flex-none"
              :class="filters.folder === item.node.path ? 'text-accent' : 'text-faint group-hover:text-subtle'"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1 truncate">{{ item.node.name }}</span>
            <span
              class="flex-none pr-1 font-mono text-[9px] tabular-nums"
              :class="filters.folder === item.node.path ? 'text-accent' : 'text-faint'"
            >{{ formatCountLocalized(item.node.count) }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Status + details -->
    <div class="mt-3 flex-none border-t border-line pt-2.5">
      <div class="flex items-center justify-between px-0.5">
        <span class="flex min-w-0 items-center gap-1.5 text-[10px] text-muted">
          <span
            class="size-[5px] flex-none rounded-full"
            :class="{
              'bg-success shadow-[0_0_0_3px_rgba(111,198,144,.1)]': statusState === 'ready',
              'bg-amber': statusState === 'loading',
              'bg-danger': statusState === 'error',
            }"
          />
          <span class="truncate">{{ statusLabel }}</span>
        </span>
        <a
          :href="statusHref"
          class="flex h-[22px] flex-none items-center gap-1 rounded-[5px] px-1 text-[9.5px] text-muted transition-colors hover:bg-hover hover:text-ink"
          :title="`${t('doctor.title', {}, 'Doctor')} — classic UI`"
        >
          <HeartPulse :size="12" :stroke-width="1.7" class="text-accent" aria-hidden="true" />
          {{ t('doctor.title', {}, 'Doctor') }}
        </a>
      </div>

      <PopoverRoot>
        <PopoverTrigger as-child>
          <button
            type="button"
            class="mt-1 flex h-[30px] w-full items-center justify-between gap-2 rounded-md px-1 text-left text-muted transition-colors hover:bg-hover hover:text-ink"
            :aria-label="t('sidebar.libraryDetails.open', {}, 'Open library details')"
          >
            <span class="min-w-0 flex-1 truncate font-mono text-[9px] tracking-[0.02em]">
              <template v-if="overview">
                {{ formatCountLocalized(overview.total_models) }} {{ t('sidebar.libraryDetails.models', {}, 'models') }} · {{ formatFileSize(overview.total_size) }}
              </template>
              <template v-else>
                {{ formatCountLocalized(rootCount) }} {{ t('sidebar.libraryDetails.models', {}, 'models') }}
              </template>
            </span>
            <ChevronRight :size="12" :stroke-width="2" class="flex-none text-subtle" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
            side="top"
            align="start"
            :side-offset="8"
            :collision-padding="10"
            class="z-[70] w-[292px] rounded-xl border border-line-strong bg-surface p-3.5 shadow-[var(--lm-menu-shadow)]"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-[8px] font-medium uppercase tracking-[0.12em] text-subtle">
                {{ t('sidebar.libraryDetails.title', {}, 'LIBRARY') }}
              </span>
              <span class="flex items-center gap-1.5 font-mono text-[8px] text-subtle">
                <span
                  class="size-[5px] rounded-full"
                  :class="statusState === 'ready' ? 'bg-success' : statusState === 'error' ? 'bg-danger' : 'bg-amber'"
                />
                {{ statusLabel }}
              </span>
            </div>

            <div v-if="overview" class="mt-3 grid grid-cols-3 gap-2">
              <div class="rounded-lg border border-line bg-ground px-2.5 py-2">
                <div class="font-mono text-[8px] uppercase tracking-[0.08em] text-subtle">{{ t('sidebar.libraryDetails.loras', {}, 'LoRAs') }}</div>
                <div class="mt-1 text-[16px] font-semibold tracking-[-0.02em] text-ink">{{ formatCountLocalized(overview.lora_count) }}</div>
              </div>
              <div class="rounded-lg border border-line bg-ground px-2.5 py-2">
                <div class="font-mono text-[8px] uppercase tracking-[0.08em] text-subtle">{{ t('sidebar.libraryDetails.checkpoints', {}, 'Checkpoints') }}</div>
                <div class="mt-1 text-[16px] font-semibold tracking-[-0.02em] text-ink">{{ formatCountLocalized(overview.checkpoint_count) }}</div>
              </div>
              <div class="rounded-lg border border-line bg-ground px-2.5 py-2">
                <div class="font-mono text-[8px] uppercase tracking-[0.08em] text-subtle">{{ t('sidebar.libraryDetails.embeddings', {}, 'Embeddings') }}</div>
                <div class="mt-1 text-[16px] font-semibold tracking-[-0.02em] text-ink">{{ formatCountLocalized(overview.embedding_count) }}</div>
              </div>
            </div>
            <div v-else-if="overviewQuery.isError.value" class="mt-3 flex items-center gap-2 rounded-lg border border-line bg-ground px-2.5 py-2 text-[10px] text-danger">
              <TriangleAlert :size="12" :stroke-width="1.8" aria-hidden="true" />
              {{ t('sidebar.libraryDetails.overviewFailed', {}, 'Library totals are unavailable right now.') }}
            </div>

            <div class="mt-2.5 flex items-center justify-between gap-2 border-t border-line pt-2.5 text-[10px]">
              <span class="text-subtle">{{ t('sidebar.libraryDetails.onDisk', {}, 'On disk') }}</span>
              <span class="font-mono text-[9.5px] text-ink-soft">{{ overview ? formatFileSize(overview.total_size) : '—' }}</span>
            </div>
            <p class="mt-1.5 text-[9.5px] leading-relaxed text-subtle">
              {{ t('sidebar.libraryDetails.sizeNote', {}, 'Disk size counts model weights across all library roots; previews and sidecars are excluded.') }}
            </p>

            <div class="mt-3 flex items-center gap-1.5 border-t border-line pt-2.5">
              <button
                type="button"
                class="flex h-7 flex-1 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-transparent text-[10px] font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
                :disabled="rescanMutation.isPending.value"
                @click="rescanMutation.mutate()"
              >
                <LoaderCircle v-if="rescanMutation.isPending.value" :size="12" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
                <RefreshCw v-else :size="12" :stroke-width="1.8" aria-hidden="true" />
                {{ rescanMutation.isPending.value ? t('sidebar.libraryDetails.rescanning', {}, 'Rescanning…') : t('sidebar.libraryDetails.rescan', {}, 'Rescan') }}
              </button>
              <a
                :href="statusHref"
                class="flex h-7 flex-1 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-transparent text-[10px] font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
              >
                <HeartPulse :size="12" :stroke-width="1.8" class="text-accent" aria-hidden="true" />
                {{ t('doctor.title', {}, 'Doctor') }}
              </a>
            </div>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
    </div>
  </aside>
</template>

<style scoped>
.folder-rail {
  min-height: 0;
}

@media (max-width: 1119px) {
  .folder-rail {
    display: none;
  }
}
</style>
