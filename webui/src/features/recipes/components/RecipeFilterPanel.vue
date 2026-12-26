<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { Check, X } from '@lucide/vue'
import { t } from '@/i18n'
import { fetchRecipeBaseModelOptions, fetchRecipeTopTags } from '../recipeApi'
import type { RecipeAvailabilityFilter, RecipePageQuery } from '../recipeTypes'

const props = withDefaults(
  defineProps<{
    open: boolean
    query: RecipePageQuery
    total: number
  }>(),
  { open: false, total: 0 },
)

const emit = defineEmits<{
  apply: [patch: Partial<RecipePageQuery>]
  close: []
}>()

const baseModelsQuery = useQuery({
  queryKey: ['recipes', 'base-models'],
  queryFn: ({ signal }) => fetchRecipeBaseModelOptions(signal),
  staleTime: 60_000,
  enabled: computed(() => props.open),
})

const topTagsQuery = useQuery({
  queryKey: ['recipes', 'top-tags'],
  queryFn: ({ signal }) => fetchRecipeTopTags(24, signal),
  staleTime: 60_000,
  enabled: computed(() => props.open),
})

const draftBase = ref<string[]>([])
const draftTags = ref<string[]>([])
const draftAvail = ref<RecipeAvailabilityFilter[]>([])
const draftWorkflow = ref(false)
const tagInput = ref('')

watch(
  () => props.open,
  (open) => {
    if (!open) return
    draftBase.value = [...props.query.baseModels]
    draftTags.value = [...props.query.tagInclude]
    draftAvail.value = [...props.query.avail]
    draftWorkflow.value = props.query.hasWorkflow
    tagInput.value = ''
  },
  { immediate: true },
)

const availOptions: Array<{ value: RecipeAvailabilityFilter; labelKey: string }> = [
  { value: 'ready', labelKey: 'recipes.resources.inLibrary' },
  { value: 'missing', labelKey: 'webui.recipes.missingChip' },
  { value: 'deleted', labelKey: 'recipes.resources.deleted' },
]

function toggleIn(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value]
}

function toggleAvail(value: RecipeAvailabilityFilter): void {
  draftAvail.value = toggleIn(draftAvail.value as string[], value) as RecipeAvailabilityFilter[]
}

const suggestionTags = computed(() => {
  const selected = new Set(draftTags.value.map((tag) => tag.toLowerCase()))
  return (topTagsQuery.data.value || []).filter((item) => !selected.has(item.tag.toLowerCase())).slice(0, 8)
})

function addTagsFromInput(): void {
  const parts = tagInput.value.split(',').map((part) => part.trim()).filter(Boolean)
  if (!parts.length) return
  const next = [...draftTags.value]
  const lower = new Set(next.map((tag) => tag.toLowerCase()))
  for (const part of parts) {
    if (!lower.has(part.toLowerCase())) {
      lower.add(part.toLowerCase())
      next.push(part)
    }
  }
  draftTags.value = next
  tagInput.value = ''
}

function resetDraft(): void {
  draftBase.value = []
  draftTags.value = []
  draftAvail.value = []
  draftWorkflow.value = false
  tagInput.value = ''
}

function applyDraft(): void {
  if (tagInput.value.trim()) addTagsFromInput()
  emit('apply', {
    baseModels: [...draftBase.value],
    tagInclude: [...draftTags.value],
    avail: [...draftAvail.value],
    hasWorkflow: draftWorkflow.value,
  })
  emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-[118]" role="dialog" aria-modal="true" :aria-label="t('recipes.filter.title', {})" data-testid="recipe-filter-overlay">
      <div class="fixed inset-0 bg-black/25" @click="emit('close')" />
      <aside class="fixed bottom-0 right-0 top-[54px] flex w-[min(340px,100vw)] flex-col border-l border-line-strong bg-sheet text-ink shadow-2xl">
        <div class="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 class="m-0 text-sm font-semibold text-ink-strong">{{ t('recipes.filter.title', {}) }}</h2>
          <button
            type="button"
            class="grid size-7 place-items-center rounded-md text-muted transition hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.close', {})"
            data-testid="recipe-filter-close"
            @click="emit('close')"
          >
            <X :size="15" aria-hidden="true" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
          <!-- Base model -->
          <section>
            <h3 class="mb-2 text-xs font-medium text-ink-soft">{{ t('webui.detail.baseModelLabel', {}) }}</h3>
            <div class="max-h-[190px] space-y-0.5 overflow-y-auto pr-1" data-testid="recipe-filter-bases">
              <label
                v-for="option in baseModelsQuery.data.value || []"
                :key="option.value"
                class="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-xs text-ink transition hover:bg-hover"
              >
                <input
                  type="checkbox"
                  class="size-3.5 accent-accent"
                  :checked="draftBase.includes(option.value)"
                  @change="draftBase = toggleIn(draftBase, option.value)"
                />
                <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
                <span class="font-mono text-[11px] text-muted">{{ option.count }}</span>
              </label>
            </div>
          </section>

          <!-- Tags -->
          <section>
            <h3 class="mb-2 text-xs font-medium text-ink-soft">{{ t('webui.recipes.tagsLabel', {}) }}</h3>
            <div v-if="draftTags.length" class="mb-2 flex flex-wrap gap-1.5">
              <span
                v-for="tag in draftTags"
                :key="tag"
                class="inline-flex h-6 items-center gap-1 rounded-md border border-accent-border bg-accent-soft px-2 text-[11.5px] text-accent"
              >
                <span>{{ tag }}</span>
                <button
                  type="button"
                  class="text-accent hover:opacity-80"
                  :aria-label="t('webui.library.removeTagAria', { tag })"
                  @click="draftTags = draftTags.filter((item) => item !== tag)"
                >
                  <X :size="11" aria-hidden="true" />
                </button>
              </span>
            </div>
            <input
              v-model="tagInput"
              type="text"
              class="h-8 w-full rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent-border"
              :placeholder="t('recipes.controls.import.addTagPlaceholder', {})"
              :aria-label="t('webui.recipes.tagsLabel', {})"
              data-testid="recipe-filter-tag-input"
              @keydown.enter.prevent="addTagsFromInput"
              @blur="addTagsFromInput"
            />
            <div v-if="suggestionTags.length" class="mt-2 flex flex-wrap gap-1">
              <button
                v-for="item in suggestionTags"
                :key="item.tag"
                type="button"
                class="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[11px] text-ink-soft transition hover:border-accent-border hover:text-accent"
                @click="draftTags = [...draftTags, item.tag]"
              >
                + {{ item.tag }}
              </button>
            </div>
          </section>

          <!-- LoRA availability -->
          <section>
            <h3 class="mb-2 text-xs font-medium text-ink-soft">{{ t('webui.recipes.availLabel', {}) }}</h3>
            <div class="space-y-0.5">
              <label
                v-for="opt in availOptions"
                :key="opt.value"
                class="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-xs text-ink transition hover:bg-hover"
              >
                <input
                  type="checkbox"
                  class="size-3.5 accent-accent"
                  :checked="draftAvail.includes(opt.value)"
                  @change="toggleAvail(opt.value)"
                />
                <span>{{ t(opt.labelKey, {}) }}</span>
              </label>
            </div>
          </section>

          <!-- Embedded workflow -->
          <section class="flex items-center justify-between gap-3 border-t border-line pt-3">
            <span class="text-xs font-medium text-ink-soft">{{ t('webui.recipes.embeddedWorkflowLabel', {}) }}</span>
            <button
              type="button"
              role="switch"
              :aria-checked="draftWorkflow ? 'true' : 'false'"
              class="relative h-[17px] w-[30px] flex-none rounded-full border transition-colors"
              :class="draftWorkflow ? 'border-accent bg-accent' : 'border-line-strong bg-surface-3'"
              data-testid="recipe-filter-workflow-switch"
              @click="draftWorkflow = !draftWorkflow"
            >
              <span
                class="absolute left-[2px] top-1/2 size-[13px] -translate-y-1/2 rounded-full bg-white transition-transform"
                :class="draftWorkflow ? 'translate-x-[13px]' : ''"
                aria-hidden="true"
              />
            </button>
          </section>
        </div>

        <div class="flex items-center justify-between gap-2 border-t border-line px-4 py-3">
          <button
            type="button"
            class="text-xs font-medium text-ink-soft transition hover:text-ink"
            data-testid="recipe-filter-reset"
            @click="resetDraft"
          >
            {{ t('common.actions.reset', {}) }}
          </button>
          <button
            type="button"
            class="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink transition hover:opacity-90"
            data-testid="recipe-filter-apply"
            @click="applyDraft"
          >
            <Check :size="14" aria-hidden="true" />
            <span>{{ t('webui.filter.showResultsCount', { count: total }) }}</span>
          </button>
        </div>
      </aside>
    </div>
  </Teleport>
</template>
