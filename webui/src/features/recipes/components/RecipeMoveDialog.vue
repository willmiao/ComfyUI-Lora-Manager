<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { X } from '@lucide/vue'
import FolderTree from '@/components/FolderTree.vue'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { collectFolderPaths } from '@/features/library/folderActions'
import {
  createRecipeSubfolder,
  fetchRecipeFolders,
  fetchRecipeRootPath,
  fetchRecipeRawFolderTree,
  moveRecipeTo,
  moveRecipesBulkTo,
} from '../recipeApi'
import { cleanRel, insertFolderNodeIntoTree, joinLoRaRootAndRelative, recipeFolderTreeToNodes } from '../recipeFormat'
import type { FolderNode } from '@/api/types'

const props = withDefaults(
  defineProps<{
    open: boolean
    recipeIds: string[]
  }>(),
  { recipeIds: () => [] },
)

const emit = defineEmits<{
  close: []
  moved: [count: number]
}>()

const toast = useToastStore()
const queryClient = useQueryClient()

const selectedRel = ref('')
const expanded = ref<Set<string>>(new Set())
const newRowOpen = ref(false)
const newRowValue = ref('')
const newRowBusy = ref(false)
const errorText = ref('')
const busy = ref(false)

const rootQuery = useQuery({
  queryKey: ['recipes', 'roots'],
  queryFn: fetchRecipeRootPath,
  staleTime: 60_000,
  enabled: computed(() => props.open),
})

const foldersQuery = useQuery({
  queryKey: ['recipes', 'folders'],
  queryFn: fetchRecipeFolders,
  staleTime: 15_000,
  enabled: computed(() => props.open),
})

const treeQuery = useQuery({
  queryKey: ['recipes', 'raw-folder-tree'],
  queryFn: fetchRecipeRawFolderTree,
  staleTime: 15_000,
  enabled: computed(() => props.open),
})

const recipesRoot = computed(() => rootQuery.data.value || '')
const rootLabel = computed(() => {
  const clean = recipesRoot.value.replace(/\\/g, '/').replace(/\/+$/, '')
  return clean.split('/').pop() || clean
})

const localExtraNodes = ref<string[]>([])
const nodes = computed<FolderNode[]>(() => {
  let list = recipeFolderTreeToNodes(treeQuery.data.value || {})
  for (const rel of localExtraNodes.value) list = insertFolderNodeIntoTree(list, rel)
  return list
})
const targetAbs = computed(() => joinLoRaRootAndRelative(recipesRoot.value, selectedRel.value))

watch(
  () => props.open,
  (open) => {
    if (!open) return
    selectedRel.value = ''
    localExtraNodes.value = []
    newRowOpen.value = false
    newRowValue.value = ''
    errorText.value = ''
    expanded.value = new Set(collectFolderPaths(nodes.value))
  },
  { immediate: true },
)

watch(nodes, (list) => {
  if (props.open && expanded.value.size === 0) expanded.value = new Set(collectFolderPaths(list))
})

async function onSubmitNewRow(): Promise<void> {
  const name = newRowValue.value.trim().replace(/^\/+|\/+$/g, '')
  if (!name || !recipesRoot.value || newRowBusy.value) return
  newRowBusy.value = true
  errorText.value = ''
  try {
    const parentAbs = joinLoRaRootAndRelative(recipesRoot.value, selectedRel.value)
    await createRecipeSubfolder(parentAbs, name)
    const rel = selectedRel.value ? `${selectedRel.value}/${name}` : name
    if (!localExtraNodes.value.includes(rel)) localExtraNodes.value = [...localExtraNodes.value, rel]
    newRowValue.value = ''
    newRowOpen.value = false
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['recipes', 'folders'] }),
      queryClient.invalidateQueries({ queryKey: ['recipes', 'raw-folder-tree'] }),
    ])
    selectedRel.value = rel
    const nextExp = new Set(expanded.value)
    nextExp.add(rel)
    if (selectedRel.value.split('/').length > 1) nextExp.add(cleanRel(selectedRel.value.split('/').slice(0, -1).join('/')))
    expanded.value = nextExp
  } catch (error) {
    errorText.value = (error as Error)?.message || t('webui.recipes.moveFailed', { message: '' })
  } finally {
    newRowBusy.value = false
  }
}

async function confirmMove(): Promise<void> {
  const ids = props.recipeIds.filter(Boolean)
  if (!ids.length || busy.value || !recipesRoot.value) return
  busy.value = true
  errorText.value = ''
  try {
    const absTarget = targetAbs.value
    if (ids.length === 1) {
      await moveRecipeTo(ids[0]!, absTarget)
    } else {
      await moveRecipesBulkTo(ids, absTarget)
    }
    emit('moved', ids.length)
    emit('close')
  } catch (error) {
    errorText.value = (error as Error)?.message || String(error)
  } finally {
    busy.value = false
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.open && !busy.value) {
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
      class="fixed inset-0 z-[130] grid place-items-center p-4 backdrop-blur-[2px]"
      style="background: var(--lm-overlay)"
      data-testid="recipe-move-overlay"
      @pointerdown.self="!busy && emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        :aria-label="recipeIds.length === 1 ? t('webui.recipes.moveDialogTitleOne', {}) : t('webui.recipes.moveDialogTitleMany', { count: recipeIds.length })"
        class="flex max-h-[90vh] w-[min(520px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-sheet text-ink shadow-[var(--lm-menu-shadow)]"
        data-testid="recipe-move-dialog"
      >
        <div class="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 class="lm-t-h2 m-0 font-semibold text-ink-strong">
            {{ recipeIds.length === 1 ? t('webui.recipes.moveDialogTitleOne', {}) : t('webui.recipes.moveDialogTitleMany', { count: recipeIds.length }) }}
          </h2>
          <button
            type="button"
            class="rounded-md p-1 text-ink-soft transition hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.close', {})"
            :disabled="busy"
            @click="emit('close')"
          >
            <X :size="18" aria-hidden="true" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <div class="flex items-center justify-between gap-2">
            <span class="lbl text-xs font-medium text-muted">{{ t('webui.recipes.moveTargetLabel', {}) }}</span>
            <button
              type="button"
              class="text-xs font-medium text-accent hover:underline disabled:opacity-50"
              :disabled="!recipesRoot"
              data-testid="recipe-move-new-folder"
              @click="newRowOpen = !newRowOpen; errorText = ''"
            >
              {{ t('sidebar.createFolder', {}) }}
            </button>
          </div>
          <FolderTree
            v-model:expanded="expanded"
            :nodes="nodes"
            :selected-path="selectedRel"
            :root-label="rootLabel"
            :max-height="'260px'"
            :new-row-open="newRowOpen"
            :new-row-parent="selectedRel"
            v-model:new-row-value="newRowValue"
            :new-row-busy="newRowBusy"
            root-test-id="recipe-move-root"
            node-test-id="recipe-move-node"
            expand-test-id="recipe-move-expand"
            new-row-input-test-id="recipe-move-new-input"
            new-row-create-test-id="recipe-move-new-create"
            @select="selectedRel = $event"
            @submit-new-row="onSubmitNewRow"
            @cancel-new-row="newRowOpen = false; newRowValue = ''"
          />
          <div class="rounded-lg border border-line bg-surface px-3 py-2.5" :title="targetAbs">
            <code class="font-mono text-xs text-ink">{{ targetAbs }}</code>
          </div>
          <p v-if="errorText" class="m-0 text-xs text-danger" role="alert" data-testid="recipe-move-error">{{ errorText }}</p>
        </div>

        <div class="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
          <span class="font-mono text-[11px] text-muted">{{ t('webui.recipes.countMany', { count: recipeIds.length }) }}</span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="inline-flex h-9 items-center justify-center rounded-lg border border-line px-3.5 lm-t-sm font-medium text-ink-soft transition hover:bg-hover hover:text-ink disabled:opacity-50"
              :disabled="busy"
              @click="emit('close')"
            >
              {{ t('common.actions.cancel', {}) }}
            </button>
            <button
              type="button"
              class="inline-flex h-9 items-center justify-center rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-50"
              :disabled="busy || !recipesRoot || !recipeIds.length"
              data-testid="recipe-move-confirm"
              @click="confirmMove"
            >
              {{ t('common.actions.move', {}) }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
