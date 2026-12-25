<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { AlertTriangle, LoaderCircle, X } from '@lucide/vue'
import type { WildcardActivateResponse, WildcardConflict, WildcardResource } from '@/api/wildcards'
import { activateWildcard } from '@/api/wildcards'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { conflictOwnerLabel, extractWildcardFailure, formatWildcardReference, previewEffectiveKey } from '../utils'

const props = withDefaults(defineProps<{
  resource: WildcardResource
  initialConflicts?: WildcardConflict[]
  initialError?: string
}>(), {
  initialConflicts: () => [],
  initialError: '',
})

const emit = defineEmits<{
  close: []
  activated: [payload: { resource?: WildcardResource; response: WildcardActivateResponse }]
}>()

const MAX_ALIAS_ROWS = 60

const toast = useToastStore()
const namespace = ref(props.resource.activation_namespace || '')
const aliasDrafts = reactive<Record<string, string>>({})
for (const entry of props.resource.entries || []) {
  const saved = props.resource.activation_aliases || {}
  aliasDrafts[entry.key] = Object.prototype.hasOwnProperty.call(saved, entry.key)
    ? String(saved[entry.key] || '')
    : ''
}

const saving = ref(false)
const errorMessage = ref(props.initialError || '')
const conflicts = ref<WildcardConflict[]>([...(props.initialConflicts || [])])
const previewSourceKey = ref(props.resource.entries?.[0]?.key || '')

const visibleEntries = computed(() => (props.resource.entries || []).slice(0, MAX_ALIAS_ROWS))
const totalEntries = computed(() => (props.resource.entries || []).length)
const renderLimitText = computed(() => {
  const params = { shown: MAX_ALIAS_ROWS, total: totalEntries.value }
  return t('wildcards.details.renderLimit', params)
})
const cleanNamespace = computed(() => namespace.value.trim().replace(/^\/+|\/+$/g, ''))

const referencePreview = computed(() => {
  const sourceKey = previewSourceKey.value || props.resource.entries?.[0]?.key || ''
  if (!sourceKey) {
    return cleanNamespace.value ? formatWildcardReference(cleanNamespace.value) : ''
  }
  const effective = previewEffectiveKey(cleanNamespace.value, sourceKey, aliasDrafts[sourceKey])
  return formatWildcardReference(effective)
})

function rowPreview(sourceKey: string): string {
  return formatWildcardReference(previewEffectiveKey(cleanNamespace.value, sourceKey, aliasDrafts[sourceKey]))
}

function onKeydown(ev: KeyboardEvent): void {
  if (ev.key !== 'Escape') return
  ev.stopPropagation()
  if (saving.value) return
  ev.preventDefault()
  emit('close')
}

onMounted(() => window.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))

async function onSave(): Promise<void> {
  if (saving.value) return
  saving.value = true
  errorMessage.value = ''
  try {
    const cleanAliases: Record<string, string> = {}
    for (const [sourceKey, rawAlias] of Object.entries(aliasDrafts)) {
      const alias = (rawAlias || '').trim()
      if (alias && alias !== sourceKey) cleanAliases[sourceKey] = alias
    }
    const res = await activateWildcard(props.resource.file_path, cleanNamespace.value, cleanAliases)
    conflicts.value = []
    toast.success(t('wildcards.messages.settingsSaved', {}))
    emit('activated', { resource: res.resource, response: res })
    emit('close')
  } catch (error) {
    const failure = extractWildcardFailure(error)
    errorMessage.value = failure.message
    conflicts.value = failure.conflicts
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-[112] flex items-center justify-center bg-[var(--lm-overlay)] p-3 backdrop-blur-[3px]"
      data-testid="wildcard-activate-overlay"
      @click.self="!saving && emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="wildcard-activate-title"
        class="flex max-h-[calc(100vh-24px)] w-[min(680px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-[var(--lm-shadow)]"
        data-testid="wildcard-activate-dialog"
        @click.stop
      >
        <div class="flex items-start justify-between gap-3 border-b border-line px-5 pb-3 pt-4">
          <div class="min-w-0">
            <h2 id="wildcard-activate-title" class="text-[16px] font-semibold text-ink-strong">
              {{ t('wildcards.activation.settingsTitle', {}) }}
            </h2>
            <p class="mt-0.5 truncate text-[12px] text-muted" :title="resource.file_path">
              {{ resource.file_name || resource.model_name || resource.file_path }}
            </p>
          </div>
          <button
            type="button"
            class="grid size-7 shrink-0 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.close', {})"
            data-testid="wildcard-activate-close"
            @click="emit('close')"
          >
            <X :size="16" />
          </button>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div>
            <label for="wildcard-ns-input" class="mb-1.5 block text-[11.5px] font-medium text-ink-soft">
              {{ t('wildcards.activation.keyPrefix', {}) }}
            </label>
            <input
              id="wildcard-ns-input"
              v-model="namespace"
              type="text"
              autocomplete="off"
              :placeholder="t('wildcards.activation.namespacePlaceholder', {})"
              :title="t('wildcards.activation.keyPrefixHelp', {})"
              class="h-9 w-full rounded-lg border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-3 font-mono text-[12.5px] text-ink outline-none focus:border-accent-border"
              data-testid="wildcard-namespace-input"
            />
          </div>

          <div class="mt-3 rounded-xl border border-line bg-surface-2 px-3.5 py-2.5">
            <div class="text-[11px] font-medium text-muted">{{ t('wildcards.activation.referencePreview', {}) }}</div>
            <div
              class="mt-1 break-all font-mono text-[13px] font-semibold text-ink"
              data-testid="wildcard-reference-preview"
            >
              {{ referencePreview }}
            </div>
          </div>

          <div v-if="totalEntries" class="mt-4">
            <div class="mb-2 flex items-center justify-between gap-2">
              <span class="text-[11.5px] font-medium text-ink-soft">{{ t('wildcards.activation.keyLabel', {}) }}</span>
              <span
                class="text-[11px] text-subtle"
                :title="t('wildcards.activation.aliasHelp', {})"
              >{{ t('wildcards.card.keys', { count: totalEntries }) }}</span>
            </div>
            <div class="max-h-[240px] overflow-y-auto rounded-xl border border-line bg-ground/40">
              <div
                v-for="entry in visibleEntries"
                :key="entry.key"
                class="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0"
                data-testid="wildcard-alias-row"
              >
                <div class="min-w-0 flex-1">
                  <div class="truncate font-mono text-[12px] text-ink" :title="entry.key">{{ entry.key }}</div>
                  <div class="truncate font-mono text-[11px] text-subtle">{{ rowPreview(entry.key) }}</div>
                </div>
                <input
                  v-model="aliasDrafts[entry.key]"
                  type="text"
                  autocomplete="off"
                  :placeholder="t('modulePages.wildcardsAliasPlaceholder', {})"
                  :aria-label="`${t('wildcards.activation.keyLabel', {})}: ${entry.key}`"
                  class="h-8 w-[180px] shrink-0 rounded-lg border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-2.5 font-mono text-[12px] text-ink outline-none focus:border-accent-border"
                  :data-testid="`wildcard-alias-input`"
                  :data-key="entry.key"
                  @focus="previewSourceKey = entry.key"
                  @input="previewSourceKey = entry.key"
                />
              </div>
            </div>
            <p v-if="totalEntries > MAX_ALIAS_ROWS" class="mt-1.5 text-[11px] text-subtle">
              {{ renderLimitText }}
            </p>
          </div>

          <div
            v-if="errorMessage"
            role="alert"
            class="mt-4 rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-[12px] leading-relaxed text-danger"
            data-testid="wildcard-activate-error"
          >
            <div class="flex items-start gap-2">
              <AlertTriangle :size="14" class="mt-0.5 shrink-0" />
              <span class="break-words">{{ errorMessage }}</span>
            </div>
          </div>

          <div
            v-if="conflicts.length"
            class="mt-3 rounded-xl border border-danger/30 bg-surface-2 px-3.5 py-3"
            data-testid="wildcard-activate-conflicts"
          >
            <div class="text-[12px] font-semibold text-ink">{{ t('modulePages.wildcardsConflictsHeading', {}) }}</div>
            <ul class="mt-2 max-h-[160px] space-y-2 overflow-y-auto">
              <li
                v-for="(conflict, idx) in conflicts"
                :key="`${conflict.key}-${idx}`"
                class="rounded-lg border border-line bg-surface px-2.5 py-1.5"
                data-testid="wildcard-conflict-item"
              >
                <div class="font-mono text-[12px] font-semibold text-ink">{{ formatWildcardReference(conflict.key) }}</div>
                <ul class="mt-1 space-y-0.5 text-[11.5px] text-muted">
                  <li v-for="(owner, oIdx) in conflict.owners || []" :key="oIdx" class="truncate" :title="conflictOwnerLabel(owner)">
                    {{ conflictOwnerLabel(owner) }}
                  </li>
                </ul>
              </li>
            </ul>
          </div>
        </div>

        <div class="flex items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3.5">
          <button
            type="button"
            class="inline-flex h-[34px] items-center justify-center rounded-lg border border-line-strong bg-transparent px-3.5 text-[12.5px] font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
            :disabled="saving"
            data-testid="wildcard-activate-cancel"
            @click="emit('close')"
          >
            {{ t('common.actions.cancel', {}) }}
          </button>
          <button
            type="button"
            class="inline-flex h-[34px] items-center justify-center gap-1.5 rounded-lg bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink transition-colors hover:bg-accent/90 disabled:pointer-events-none disabled:opacity-55"
            :disabled="saving"
            data-testid="wildcard-activate-save"
            @click="onSave"
          >
            <LoaderCircle v-if="saving" :size="14" class="animate-spin" aria-hidden="true" />
            {{ t('wildcards.activation.saveActivate', {}) }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
