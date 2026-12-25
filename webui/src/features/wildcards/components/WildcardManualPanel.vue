<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { AlertTriangle, FolderOpen, LoaderCircle, Search, X } from '@lucide/vue'
import type { WildcardActiveResponse } from '@/api/wildcards'
import { fetchActiveWildcards, openWildcardLocation } from '@/api/wildcards'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { errorMessageOf, formatWildcardReference } from '../utils'

const emit = defineEmits<{
  close: []
}>()

const toast = useToastStore()
const search = ref('')
const loading = ref(false)
const errorText = ref('')
const openingFolder = ref(false)
const data = ref<WildcardActiveResponse | null>(null)

const manualEntries = computed(() => data.value?.manual?.entries || [])
const runtimeConflicts = computed(() => data.value?.runtime_conflicts || [])

let searchTimer: ReturnType<typeof setTimeout> | null = null
let requestSeq = 0

async function load(searchTerm = ''): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  errorText.value = ''
  try {
    const res = await fetchActiveWildcards(searchTerm || undefined)
    if (seq !== requestSeq) return
    data.value = res
  } catch (error) {
    if (seq !== requestSeq) return
    errorText.value = errorMessageOf(error)
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

function onSearchInput(ev: Event): void {
  search.value = (ev.target as HTMLInputElement).value
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void load(search.value.trim()), 250)
}

async function onOpenManualFolder(): Promise<void> {
  if (openingFolder.value) return
  openingFolder.value = true
  try {
    await openWildcardLocation()
  } catch (error) {
    toast.error(errorMessageOf(error))
  } finally {
    openingFolder.value = false
  }
}

function conflictLine(conflict: Record<string, unknown>): string {
  const owners = conflict.owners
  const ownerText = Array.isArray(owners)
    ? owners.map((o) => String(typeof o === 'object' && o !== null ? JSON.stringify(o) : o)).join(', ')
    : ''
  const kept = typeof conflict.kept === 'string' ? conflict.kept : ''
  return [ownerText, kept].filter(Boolean).join(' — ')
}

function onKeydown(ev: KeyboardEvent): void {
  if (ev.key !== 'Escape') return
  ev.stopPropagation()
  ev.preventDefault()
  emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
  void load()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  if (searchTimer) clearTimeout(searchTimer)
})
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-[106] flex items-center justify-center bg-[var(--lm-overlay)] p-3 backdrop-blur-[3px]"
      data-testid="wildcard-manual-overlay"
      @click.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="wildcard-manual-title"
        class="flex max-h-[calc(100vh-32px)] w-[min(840px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-[var(--lm-shadow)]"
        data-testid="wildcard-manual-panel"
      >
        <div class="flex items-center justify-between gap-3 border-b border-line px-5 pb-3 pt-4">
          <h2 id="wildcard-manual-title" class="text-[16px] font-semibold text-ink-strong">
            {{ t('modulePages.wildcardsManualTitle', {}) }}
          </h2>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-2.5 text-[12px] font-medium text-ink-soft hover:bg-hover disabled:opacity-50"
              :disabled="openingFolder"
              data-testid="wildcard-manual-open-folder"
              @click="onOpenManualFolder"
            >
              <FolderOpen :size="14" aria-hidden="true" />
              {{ t('modulePages.wildcardsOpenManualFolder', {}) }}
            </button>
            <button
              type="button"
              class="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink"
              :aria-label="t('common.actions.close', {})"
              data-testid="wildcard-manual-close"
              @click="emit('close')"
            >
              <X :size="16" />
            </button>
          </div>
        </div>

        <div class="border-b border-line px-5 py-2.5">
          <div class="flex h-9 max-w-md items-center gap-2 rounded-lg border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-2.5">
            <Search :size="14" class="text-subtle" aria-hidden="true" />
            <input
              :value="search"
              type="search"
              autocomplete="off"
              :placeholder="t('settings.search.placeholder', {})"
              class="min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none"
              data-testid="wildcard-manual-search"
              @input="onSearchInput"
            />
          </div>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <p v-if="loading && !data" class="flex items-center justify-center gap-2 py-10 text-[12.5px] text-muted">
            <LoaderCircle :size="14" class="animate-spin" />
            {{ t('wildcards.loading', {}) }}
          </p>
          <p v-else-if="errorText" class="py-8 text-center text-[12.5px] text-danger" data-testid="wildcard-manual-error">{{ errorText }}</p>
          <template v-else>
            <section>
              <h3 class="text-[12.5px] font-semibold text-ink">
                {{ t('modulePages.wildcardsManualPreview', {}) }}
                <span class="ml-1 text-[11.5px] font-normal text-subtle">{{ manualEntries.length }}</span>
              </h3>
              <p v-if="!manualEntries.length" class="mt-2 rounded-xl border border-dashed border-line px-3 py-6 text-center text-[12px] text-subtle" data-testid="wildcard-manual-empty">
                {{ t('modulePages.wildcardsManualEmpty', {}) }}
              </p>
              <ul v-else class="mt-2 space-y-1.5" data-testid="wildcard-manual-list">
                <li
                  v-for="entry in manualEntries"
                  :key="`${entry.key}-${entry.source_path || ''}`"
                  class="rounded-xl border border-line bg-surface-2 px-3 py-2"
                  data-testid="wildcard-manual-item"
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="font-mono text-[12.5px] font-semibold text-ink">{{ formatWildcardReference(entry.key) }}</span>
                    <span class="text-[11px] text-subtle">{{ t('wildcards.details.valueCount', { count: entry.values_count || 0 }) }}</span>
                  </div>
                  <div v-if="entry.source_path" class="mt-0.5 truncate font-mono text-[11px] text-muted">{{ entry.source_path }}</div>
                  <div v-if="entry.reference_problem" class="mt-1 flex items-center gap-1 text-[11px] text-danger" :title="entry.reference_problem">
                    <AlertTriangle :size="12" />
                    {{ entry.reference_problem }}
                  </div>
                  <div v-if="entry.sample_values && entry.sample_values.length" class="mt-1.5 flex flex-wrap gap-1">
                    <span
                      v-for="(sample, idx) in entry.sample_values"
                      :key="idx"
                      class="max-w-full truncate rounded bg-surface px-1.5 py-0.5 text-[11px] text-ink-soft"
                      :title="sample"
                    >{{ sample }}</span>
                  </div>
                </li>
              </ul>
            </section>

            <section class="mt-5">
              <h3 class="text-[12.5px] font-semibold text-ink">{{ t('modulePages.wildcardsRuntimeConflicts', {}) }}</h3>
              <p v-if="!runtimeConflicts.length" class="mt-2 text-[12px] text-subtle" data-testid="wildcard-conflicts-empty">
                {{ t('modulePages.wildcardsNoConflicts', {}) }}
              </p>
              <ul v-else class="mt-2 space-y-1.5" data-testid="wildcard-runtime-conflicts">
                <li
                  v-for="(conflict, idx) in runtimeConflicts"
                  :key="idx"
                  class="rounded-xl border border-amber/40 bg-amber/10 px-3 py-2"
                  data-testid="wildcard-runtime-conflict-item"
                >
                  <div class="font-mono text-[12px] font-semibold text-ink">{{ formatWildcardReference(String(conflict.key || '')) }}</div>
                  <div v-if="conflictLine(conflict)" class="mt-0.5 text-[11.5px] text-muted">{{ conflictLine(conflict) }}</div>
                </li>
              </ul>
            </section>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>
