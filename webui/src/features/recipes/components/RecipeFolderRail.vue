<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  Folder,
  FolderOpen,
  FolderPlus,
  House,
  LoaderCircle,
  SlidersHorizontal,
  X,
} from '@lucide/vue'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger,
} from 'reka-ui'
import type { FolderNode } from '@/api/types'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { useSidebarStore } from '@/stores/sidebar'
import { readStorage, writeStorage } from '@/runtime/theme'
import { fetchRecipeFolders, createRecipeSubfolder, fetchRecipeRootPath } from '../recipeApi'
import { cleanRel, computeFolderCounts, filterNonEmptyFolderNodes, foldersListToNestedMap, recipeFolderTreeToNodes } from '../recipeFormat'
import { fetchRecipesPage } from '../recipeApi'
import { DEFAULT_RECIPE_SORT } from '../recipeQuery'
import type { RecipeAvailabilityFilter, RecipePageQuery } from '../recipeTypes'

const props = defineProps<{
  selectedFolder: string
  recursive: boolean
}>()

const emit = defineEmits<{
  selectFolder: [path: string]
  toggleRecursive: []
  moveDropped: [recipeId: string, targetRel: string]
}>()

const toast = useToastStore()
const sidebar = useSidebarStore()
const queryClient = useQueryClient()

const SHOW_EMPTY_KEY = 'recipes_rail_show_empty'
const showEmpty = ref(readStorage(SHOW_EMPTY_KEY) !== '0')

const foldersQuery = useQuery({
  queryKey: ['recipes', 'folders'],
  queryFn: fetchRecipeFolders,
  staleTime: 30_000,
})

const rootPathQuery = useQuery({
  queryKey: ['recipes', 'roots'],
  queryFn: fetchRecipeRootPath,
  staleTime: 60_000,
})

const indexQuery = useQuery({
  queryKey: ['recipes', 'folder-count-index'],
  queryFn: async () => {
    const baseQ: RecipePageQuery = {
      search: '',
      folder: '',
      recursive: true,
      sort: DEFAULT_RECIPE_SORT,
      favoritesOnly: false,
      baseModels: [],
      tagInclude: [] as string[],
      avail: [] as RecipeAvailabilityFilter[],
      hasWorkflow: false,
    }
    const folders: string[] = []
    let total = 0
    for (let page = 1; page <= 20; page++) {
      const res = await fetchRecipesPage(baseQ, page, 500)
      total = res.total
      for (const item of res.items) folders.push(String(item.folder || ''))
      if (page >= res.total_pages || !res.items.length) break
    }
    return { folders, total }
  },
  staleTime: 30_000,
})

const rootCount = computed(() => indexQuery.data.value?.total ?? 0)
const countMap = computed(() =>
  computeFolderCounts(foldersQuery.data.value || [], indexQuery.data.value?.folders || []),
)
const allNodes = computed(() =>
  recipeFolderTreeToNodes(foldersListToNestedMap(foldersQuery.data.value || []), countMap.value),
)
const nodes = computed(() =>
  showEmpty.value ? allNodes.value : filterNonEmptyFolderNodes(allNodes.value),
)

const expanded = ref<Set<string>>(new Set())
let defaultExpandedApplied = false

watch(
  allNodes,
  (list) => {
    if (!defaultExpandedApplied && list.length) {
      defaultExpandedApplied = true
      expanded.value = new Set(list.map((n) => n.path))
    }
  },
  { immediate: true },
)

interface FlatRow {
  node: FolderNode
  depth: number
  hasChildren: boolean
  isExpanded: boolean
}

const rows = computed<FlatRow[]>(() => {
  const out: FlatRow[] = []
  const walk = (list: FolderNode[], depth: number) => {
    for (const node of list) {
      const hasChildren = node.children.length > 0
      const isExpanded = expanded.value.has(node.path)
      out.push({ node, depth, hasChildren, isExpanded })
      if (hasChildren && isExpanded) walk(node.children, depth + 1)
    }
  }
  walk(nodes.value, 0)
  return out
})

function toggleExpand(path: string): void {
  const next = new Set(expanded.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  expanded.value = next
}

function collapseAll(): void {
  expanded.value = new Set()
}

function toggleShowEmpty(): void {
  showEmpty.value = !showEmpty.value
  writeStorage(SHOW_EMPTY_KEY, showEmpty.value ? '1' : '0')
}

/* Inline New folder row */
const inlineOpen = ref(false)
const inlineValue = ref('')
const inlineBusy = ref(false)
const inlineError = ref('')

function openInline(): void {
  inlineOpen.value = true
  inlineValue.value = ''
  inlineError.value = ''
}

function closeInline(): void {
  inlineOpen.value = false
  inlineValue.value = ''
  inlineError.value = ''
}

async function submitInline(): Promise<void> {
  const name = inlineValue.value.trim().replace(/^\/+|\/+$/g, '')
  if (!name || inlineBusy.value) return
  const root = rootPathQuery.data.value || ''
  if (!root) return
  inlineBusy.value = true
  inlineError.value = ''
  const parentRel = cleanRel(props.selectedFolder)
  try {
    const parentAbs = parentRel ? `${root.replace(/\/+$/, '')}/${parentRel}` : root
    await createRecipeSubfolder(parentAbs, name)
    const createdRel = parentRel ? `${parentRel}/${name}` : name
    const nextExp = new Set(expanded.value)
    for (const p of parentRel.split('/').filter(Boolean)) nextExp.add(p)
    if (parentRel) nextExp.add(parentRel)
    expanded.value = nextExp
    closeInline()
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['recipes', 'folders'] }),
      queryClient.invalidateQueries({ queryKey: ['recipes', 'raw-folder-tree'] }),
    ])
    emit('selectFolder', createdRel)
  } catch (error) {
    inlineError.value = (error as Error)?.message || ''
  } finally {
    inlineBusy.value = false
  }
}

/* Drop recipe cards into folders */
const dropTarget = ref<string | null>(null)

function onDragOver(event: DragEvent, rel: string): void {
  if (!event.dataTransfer?.types.includes('application/x-lm-recipe-id')) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
  dropTarget.value = rel
}

function onDrop(event: DragEvent, rel: string): void {
  event.preventDefault()
  dropTarget.value = null
  const id = event.dataTransfer?.getData('application/x-lm-recipe-id') || event.dataTransfer?.getData('text/plain') || ''
  if (id) emit('moveDropped', id, rel)
}

const menuItemClass =
  'flex h-8 cursor-pointer items-center gap-2 rounded-[7px] px-[9px] lm-t-menu text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]'

</script>

<template>
  <aside
    class="folder-rail flex h-full min-h-0 w-[var(--folder-rail-w,232px)] flex-none flex-col border-r border-line bg-rail px-3 pb-4 pt-[18px]"
    :aria-label="t('sidebar.foldersTitle', {})"
    data-testid="recipe-folder-rail"
  >
    <div class="flex flex-none items-center justify-between px-1.5 pb-3">
      <span class="lm-t-xs font-medium text-subtle">{{ t('sidebar.foldersTitle', {}) }}</span>
      <div class="flex items-center gap-1">
        <button
          type="button"
          class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink"
          :aria-label="t('sidebar.createFolder', {})"
          :title="t('sidebar.createFolder', {})"
          data-testid="recipe-folder-new"
          @click="openInline"
        >
          <FolderPlus :size="14" :stroke-width="1.7" aria-hidden="true" />
        </button>
        <DropdownMenuRoot>
          <DropdownMenuTrigger as-child>
            <button
              type="button"
              class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink data-[state=open]:bg-hover data-[state=open]:text-ink"
              :aria-label="t('sidebar.viewOptions', {})"
              :title="t('sidebar.viewOptions', {})"
              data-testid="recipe-rail-view-options"
            >
              <SlidersHorizontal :size="13" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuPortal>
            <DropdownMenuContent
              align="end"
              :side-offset="6"
              :collision-padding="10"
              class="z-[70] w-[208px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]"
            >
              <DropdownMenuCheckboxItem
                :model-value="recursive"
                :class="menuItemClass"
                data-testid="recipe-rail-recursive"
                @select.prevent
                @update:model-value="emit('toggleRecursive')"
              >
                <Check v-if="recursive" :size="13" class="w-3.5 flex-none text-accent" aria-hidden="true" />
                <span v-else class="w-3.5 flex-none" aria-hidden="true" />
                <span>{{ t('sidebar.recursiveOn', {}) }}</span>
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                :model-value="showEmpty"
                :class="menuItemClass"
                data-testid="recipe-rail-show-empty"
                @select.prevent
                @update:model-value="toggleShowEmpty"
              >
                <Check v-if="showEmpty" :size="13" class="w-3.5 flex-none text-accent" aria-hidden="true" />
                <span v-else class="w-3.5 flex-none" aria-hidden="true" />
                <span>{{ t('sidebar.showEmptyFolders', {}) }}</span>
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenuRoot>
        <button
          type="button"
          class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
          :disabled="expanded.size === 0"
          :aria-label="t('sidebar.collapseAll', {})"
          :title="t('sidebar.collapseAll', {})"
          @click="collapseAll"
        >
          <ChevronsDownUp :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink"
          :aria-label="sidebar.isNarrow ? t('common.actions.close', {}) : t('sidebar.hideOnThisPage', {})"
          :title="sidebar.isNarrow ? t('common.actions.close', {}) : t('sidebar.hideOnThisPage', {})"
          data-testid="recipe-rail-hide"
          @click="sidebar.isNarrow ? sidebar.closeDrawer() : sidebar.setHidden(true)"
        >
          <ChevronLeft :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </div>
    </div>

    <!-- Root -->
    <button
      type="button"
      class="flex h-[34px] flex-none items-center gap-2 rounded-lg px-2 text-left lm-t-rail-root font-semibold transition-colors"
      :class="selectedFolder === '' ? 'bg-accent-soft text-ink-strong' : 'text-muted hover:bg-hover hover:text-ink'"
      :data-drop-target="dropTarget === '' ? 'true' : undefined"
      :aria-current="selectedFolder === '' ? 'page' : undefined"
      data-testid="recipe-folder-root"
      @click="emit('selectFolder', '')"
      @dragover="onDragOver($event, '')"
      @dragleave="dropTarget = null"
      @drop="onDrop($event, '')"
    >
      <House :size="15" :stroke-width="1.7" :class="selectedFolder === '' ? 'text-accent' : 'text-subtle'" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate">{{ t('webui.recipes.recipeRoot', {}) }}</span>
      <span
        class="flex-none font-mono lm-t-micro tabular-nums"
        :class="selectedFolder === '' ? 'text-accent' : 'text-subtle'"
      >{{ rootCount }}</span>
    </button>

    <!-- Inline new folder input -->
    <div
      v-if="inlineOpen"
      class="mt-1.5 flex flex-col gap-1.5 rounded-lg border border-accent-border bg-accent-soft/30 p-2"
      data-testid="recipe-folder-inline-form"
    >
      <div class="flex items-center gap-1.5">
        <LoaderCircle v-if="inlineBusy" :size="14" class="animate-spin text-accent" aria-hidden="true" />
        <FolderPlus v-else :size="14" class="text-accent" aria-hidden="true" />
        <input
          v-model="inlineValue"
          type="text"
          class="h-7 min-w-0 flex-1 rounded-md border border-accent bg-ground px-2 text-xs text-ink outline-none"
          :placeholder="t('settings.directoryPicker.newFolderPlaceholder', {})"
          :aria-label="t('sidebar.createFolder', {})"
          :disabled="inlineBusy"
          @keydown.enter.prevent="submitInline"
          @keydown.escape.stop.prevent="closeInline"
        />
      </div>
      <p v-if="inlineError" class="m-0 text-[11px] text-danger" role="alert">{{ inlineError }}</p>
      <div class="flex items-center justify-end gap-1.5">
        <button
          type="button"
          class="inline-flex h-6 items-center rounded-md bg-accent px-2 text-[11px] font-semibold text-accent-ink disabled:opacity-50"
          :disabled="inlineBusy || !inlineValue.trim()"
          data-testid="recipe-folder-inline-create"
          @click="submitInline"
        >
          {{ t('sidebar.createFolder', {}) }}
        </button>
        <button
          type="button"
          class="grid size-6 place-items-center rounded-md text-muted hover:bg-hover hover:text-ink"
          :aria-label="t('common.actions.cancel', {})"
          @click="closeInline"
        >
          <X :size="12" aria-hidden="true" />
        </button>
      </div>
    </div>

    <!-- Folder rows -->
    <div class="mt-2 min-h-0 flex-1 overflow-y-auto pr-0.5" data-testid="recipe-folder-list">
      <p v-if="!rows.length" class="m-0 px-2 pt-2 text-xs text-subtle">{{ t('sidebar.noFolders', {}) }}</p>
      <div class="flex flex-col gap-px" role="group" :aria-label="t('sidebar.foldersTitle', {})">
        <div
          v-for="row in rows"
          :key="row.node.path"
          class="group flex h-[29px] items-center rounded-[7px] pr-1 transition-colors"
          :class="[
            selectedFolder === row.node.path ? 'bg-accent-soft' : 'hover:bg-hover',
            dropTarget === row.node.path ? 'bg-accent-soft ring-1 ring-accent-border' : '',
          ]"
          :style="{ paddingLeft: `${Math.min(row.depth, 4) * 13 + 4}px` }"
          @dragover="onDragOver($event, row.node.path)"
          @dragleave="dropTarget = null"
          @drop="onDrop($event, row.node.path)"
        >
          <button
            v-if="row.hasChildren"
            type="button"
            tabindex="-1"
            class="grid size-5 flex-none place-items-center rounded text-subtle transition-colors hover:bg-hover hover:text-ink"
            :aria-label="row.node.name"
            @click.stop="toggleExpand(row.node.path)"
          >
            <component :is="row.isExpanded ? ChevronDown : ChevronRight" :size="12" :stroke-width="2" aria-hidden="true" />
          </button>
          <span v-else class="size-5 flex-none" aria-hidden="true" />
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-2 py-1 text-left lm-t-rail transition-colors"
            :class="selectedFolder === row.node.path ? 'font-medium text-ink-strong' : 'text-muted group-hover:text-ink'"
            :title="row.node.path"
            :aria-current="selectedFolder === row.node.path ? 'page' : undefined"
            data-testid="recipe-folder-item"
            :data-folder="row.node.path"
            @click="emit('selectFolder', row.node.path)"
          >
            <component
              :is="row.isExpanded && row.hasChildren ? FolderOpen : Folder"
              :size="14"
              :stroke-width="1.6"
              class="flex-none"
              :class="selectedFolder === row.node.path ? 'text-accent' : 'text-faint group-hover:text-subtle'"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1 truncate">{{ row.node.name }}</span>
            <span
              class="flex-none pr-1 font-mono lm-t-micro tabular-nums"
              :class="selectedFolder === row.node.path ? 'text-accent' : 'text-faint'"
            >{{ row.node.count }}</span>
          </button>
        </div>
      </div>
    </div>
  </aside>
</template>
