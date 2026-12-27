<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { X } from '@lucide/vue'
import { AVAILABLE_LOCALES, t } from '@/i18n'
import { saveAppSettings } from '@/api/lora'
import { validateDirectoryPath } from '@/api/settingsExtras'
import { useUiStore } from '@/stores/ui'
import { useStartupGateStore, welcomeLibrariesFromInfo } from '@/stores/startupGate'
import { formatCount, formatFileSize } from '@/lib/format'
import { libraryLabelKey } from '@/lib/startupStage'

type RootGroupKey = 'loras' | 'checkpoints' | 'unet' | 'embeddings'

const ROOT_GROUPS: { key: RootGroupKey; label: string }[] = [
  { key: 'loras', label: 'LoRA' },
  { key: 'checkpoints', label: 'Checkpoint' },
  { key: 'unet', label: 'Diffusion' },
  { key: 'embeddings', label: 'Embedding' },
]

const ui = useUiStore()
const gate = useStartupGateStore()

const editingRoots = ref(false)
const activeGroup = ref<RootGroupKey>('loras')
const addPathText = ref('')
const validating = ref(false)
const savingRoots = ref(false)
const rootEditorError = ref('')
const rootDraft = reactive<Record<RootGroupKey, string[]>>({
  loras: [],
  checkpoints: [],
  unet: [],
  embeddings: [],
})

const libraries = computed(() => welcomeLibrariesFromInfo(gate.info))
const targetKey = computed(() => (gate.info?.standalone ? 'folder_paths' : 'extra_folder_paths'))
const hasAnyValidRoot = computed(() =>
  libraries.value.some((item) => item.data.roots.some((root) => root.exists)),
)

function cloneRootsToDraft(): void {
  const src = (ui.settings as Record<string, unknown>)[targetKey.value] as Record<string, unknown> | undefined
  for (const g of ROOT_GROUPS) {
    const list = src?.[g.key]
    rootDraft[g.key] = Array.isArray(list) ? list.map((x) => String(x).trim()).filter(Boolean) : []
  }
  addPathText.value = ''
  rootEditorError.value = ''
}

function toggleEditor(): void {
  if (editingRoots.value) {
    editingRoots.value = false
    return
  }
  cloneRootsToDraft()
  editingRoots.value = true
}

function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '')
}

async function addValidatedFolder(): Promise<void> {
  const path = addPathText.value.trim()
  rootEditorError.value = ''
  if (!path) return
  const existing = rootDraft[activeGroup.value].map(normPath)
  if (existing.includes(normPath(path))) {
    rootEditorError.value = t('webui.settings.rootManagerDuplicate', {})
    return
  }
  validating.value = true
  try {
    const res = await validateDirectoryPath(path)
    if (!res || res.exists !== true || res.is_directory !== true) {
      rootEditorError.value = t('webui.settings.rootManagerInvalidDir', {})
      return
    }
    rootDraft[activeGroup.value] = [...rootDraft[activeGroup.value], path]
    addPathText.value = ''
  } catch {
    rootEditorError.value = t('webui.settings.rootManagerInvalidDir', {})
  } finally {
    validating.value = false
  }
}

function removeDraftFolder(idx: number): void {
  rootDraft[activeGroup.value] = rootDraft[activeGroup.value].filter((_, i) => i !== idx)
}

const overlapError = computed(() => {
  const ck = new Set(rootDraft.checkpoints.map(normPath).filter(Boolean))
  return rootDraft.unet.map(normPath).filter(Boolean).some((p) => ck.has(p))
})

async function saveRoots(): Promise<void> {
  if (savingRoots.value || overlapError.value) return
  savingRoots.value = true
  rootEditorError.value = ''
  try {
    const out: Record<string, string[]> = {
      loras: [...rootDraft.loras],
      checkpoints: [...rootDraft.checkpoints],
      unet: [...rootDraft.unet],
      embeddings: [...rootDraft.embeddings],
    }
    await saveAppSettings({ [targetKey.value]: out })
    ui.setSettings({ ...ui.settings, [targetKey.value]: out })
    // S1 runs before scanners initialize: config.apply_library_settings has
    // already refreshed live roots, so re-estimate in place without reload.
    await gate.loadFirstRunInfo({ preserveDraft: true })
    editingRoots.value = false
  } catch (error) {
    rootEditorError.value = (error as Error)?.message || t('webui.settings.rootManagerInvalidDir', {})
  } finally {
    savingRoots.value = false
  }
}

async function onLanguageChange(event: Event): Promise<void> {
  const locale = (event.target as HTMLSelectElement).value
  try {
    await gate.changeLanguage(locale)
  } catch {
    // Keep previous language when persistence fails.
  }
}

function onSidecarModeChange(mode: 'alongside' | 'centralized'): void {
  gate.setSidecarDraft(mode)
}

function libraryStats(data: { file_count: number; total_bytes: number }): string {
  return t('firstRun.libraryStats', {
    count: formatCount(data.file_count),
    size: formatFileSize(data.total_bytes),
  })
}

function rootPathsText(data: { roots: { path: string }[] }): string {
  return data.roots.map((r) => r.path).join('\n')
}
</script>

<template>
  <div class="flex min-h-full flex-1 flex-col bg-ground font-sans text-ink" data-testid="startup-welcome">
    <header class="flex h-[58px] flex-none items-center justify-between border-b border-line bg-header px-4 sm:px-5">
      <span class="flex items-center gap-[9px]">
        <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
          <rect width="26" height="26" rx="7" fill="var(--lm-accent-soft)" />
          <path d="M7.2 6.3h4.6v8.74h2.3l4.56 4.56H7.2Z" fill="var(--lm-accent)" />
        </svg>
        <span class="text-sm font-semibold tracking-[-0.015em] text-ink-strong">LoRA Manager</span>
      </span>

      <div class="flex items-center gap-2">
        <div class="relative">
          <label for="startup-language-select" class="sr-only">{{ t('firstRun.language.label', {}) }}</label>
          <select
            id="startup-language-select"
            :value="ui.settings.language || 'en'"
            class="h-[34px] cursor-pointer appearance-none rounded-[9px] border border-line-strong bg-surface pl-3 pr-8 lm-t-label font-medium text-ink-soft outline-none"
            data-testid="startup-language-select"
            @change="onLanguageChange"
          >
            <option v-for="item in AVAILABLE_LOCALES" :key="item.code" :value="item.code">{{ item.nativeName }}</option>
          </select>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--lm-muted)" stroke-width="2" class="pointer-events-none absolute right-2.5 top-[10px]" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </div>
        <button
          type="button"
          class="grid size-[34px] place-items-center rounded-[9px] border-0 bg-transparent text-muted hover:bg-hover hover:text-ink"
          :aria-label="t('header.theme.toggle', {})"
          :title="t('header.theme.toggle', {})"
          data-testid="startup-theme-toggle"
          @click="ui.setThemeMode(ui.resolvedTheme === 'dark' ? 'light' : 'dark')"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M20.9 13.5A8.5 8.5 0 1 1 10.5 3.1a7 7 0 0 0 10.4 10.4Z" /></svg>
        </button>
      </div>
    </header>

    <main class="flex flex-1 items-center justify-center px-4 py-6 sm:px-10">
      <div class="w-full max-w-[800px]">
        <h1 class="lm-welcome-title m-0 font-semibold tracking-[-0.025em] text-ink-strong">{{ t('firstRun.title', {}) }}</h1>

        <section class="mt-5 overflow-hidden rounded-2xl border border-line-strong bg-sheet shadow-[var(--lm-shadow)]">
          <div class="flex items-center justify-between px-4 pt-3.5 pb-3 sm:px-6">
            <h2 class="m-0 lm-t-base font-semibold text-ink">{{ t('sidebar.foldersTitle', {}) }}</h2>
            <button
              type="button"
              class="flex h-[30px] items-center gap-1.5 rounded-lg border-0 bg-transparent px-2 text-xs font-medium text-accent hover:bg-accent-soft"
              data-testid="startup-edit-roots"
              @click="toggleEditor"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /><path d="M12 11v4M10 13h4" /></svg>
              {{ editingRoots ? t('common.actions.done', {}) : t('common.actions.change', {}) }}
            </button>
          </div>

          <!-- Inline root editor (same persistence contract as ModelRootsDialog) -->
          <div v-if="editingRoots" class="mx-4 mb-3 rounded-xl border border-dashed border-line-bright bg-surface p-3 sm:mx-6" data-testid="startup-root-editor">
            <p v-if="!gate.info?.standalone" class="mb-2.5 text-xs leading-relaxed text-muted">{{ t('webui.settings.rootManagerPluginNote', {}) }}</p>
            <div class="mb-2.5 flex flex-wrap items-center gap-1.5">
              <button
                v-for="g in ROOT_GROUPS"
                :key="g.key"
                type="button"
                class="h-8 rounded-lg border px-2.5 text-xs font-medium"
                :class="activeGroup === g.key ? 'border-accent-border bg-accent-soft text-accent' : 'border-line text-muted hover:bg-hover'"
                :aria-pressed="activeGroup === g.key"
                @click="activeGroup = g.key"
              >{{ g.label }} ({{ rootDraft[g.key].length }})</button>
            </div>

            <div class="mb-2.5 divide-y divide-line rounded-lg border border-line bg-ground">
              <div v-if="!rootDraft[activeGroup].length" class="px-3 py-2.5 text-xs text-muted">{{ t('settings.downloadSkipBaseModels.summary.none', {}) }}</div>
              <div v-for="(p, idx) in rootDraft[activeGroup]" :key="p" class="flex items-center gap-2 px-3 py-1.5">
                <span class="min-w-0 flex-1 truncate font-mono text-xs text-ink" :title="p">{{ p }}</span>
                <button type="button" class="grid size-7 place-items-center rounded text-muted hover:text-danger" :aria-label="t('common.actions.remove', {})" @click="removeDraftFolder(idx)">
                  <X :size="13" />
                </button>
              </div>
            </div>

            <div class="flex flex-col gap-2 sm:flex-row">
              <input
                v-model="addPathText"
                type="text"
                :placeholder="t('webui.settings.rootManagerAddPlaceholder', {})"
                class="h-9 min-w-0 flex-1 rounded-lg border border-line-strong bg-[var(--lm-input)] px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                data-testid="startup-root-add-input"
                @keyup.enter="addValidatedFolder"
              >
              <button
                type="button"
                class="h-9 flex-none rounded-lg border border-accent-border bg-accent-soft px-3 text-xs font-semibold text-accent disabled:opacity-50"
                :disabled="validating || !addPathText.trim()"
                data-testid="startup-root-add-btn"
                @click="addValidatedFolder"
              >{{ t('webui.settings.rootManagerValidate', {}) }}</button>
            </div>

            <p v-if="overlapError" class="mt-2 text-xs text-danger">{{ t('webui.settings.rootManagerOverlap', {}) }}</p>
            <p v-else-if="rootEditorError" class="mt-2 text-xs text-danger" data-testid="startup-root-editor-error">{{ rootEditorError }}</p>

            <div class="mt-3 flex items-center justify-end gap-2">
              <button type="button" class="h-9 rounded-lg border border-line-strong bg-surface px-3.5 text-xs font-medium text-ink-soft hover:bg-hover" data-testid="startup-root-cancel" @click="editingRoots = false">{{ t('common.actions.cancel', {}) }}</button>
              <button type="button" class="h-9 rounded-lg bg-accent px-4 text-xs font-semibold text-accent-ink disabled:opacity-50" :disabled="savingRoots || overlapError" data-testid="startup-root-save" @click="saveRoots">{{ t('common.actions.save', {}) }}</button>
            </div>
          </div>

          <div class="border-t border-line px-4 sm:px-6" :aria-busy="gate.infoLoading">
            <div v-if="gate.infoLoading && !libraries.length" class="flex flex-col gap-3 py-5">
              <div v-for="i in 4" :key="i" class="h-8 animate-pulse rounded bg-surface-2" />
            </div>
            <div v-else-if="gate.infoError && !libraries.length" class="flex items-center justify-between gap-3 py-4">
              <span class="text-xs text-danger" :title="gate.infoErrorDetail">{{ t('firstRun.errors.loadFailed', {}) }}</span>
              <button type="button" class="h-8 rounded-lg border border-line-strong bg-surface px-3 text-xs text-ink-soft hover:bg-hover" @click="gate.loadFirstRunInfo()">{{ t('common.actions.retry', {}) }}</button>
            </div>
            <div
              v-for="(item, idx) in libraries"
              :key="item.key"
              class="flex flex-col justify-center gap-1 py-2.5 sm:min-h-[62px] sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              :class="idx > 0 ? 'border-t border-line' : ''"
              :data-testid="`startup-library-${item.key}`"
            >
              <div class="min-w-0">
                <div class="lm-t-base font-semibold text-ink">{{ t(libraryLabelKey(item.key), {}) }}</div>
                <div class="mt-0.5 flex min-w-0 items-center gap-2">
                  <span
                    class="truncate font-mono lm-t-label text-muted"
                    :title="rootPathsText(item.data)"
                  >{{ item.data.roots.map((r) => r.path).join(', ') || '—' }}<span v-if="item.data.roots.length > 1" class="text-subtle"> ({{ item.data.roots.length }})</span></span>
                  <span
                    v-if="item.data.roots.some((r) => !r.exists)"
                    class="flex-none text-xs font-medium text-danger"
                  >{{ t('firstRun.rootMissing', {}) }}</span>
                </div>
              </div>
              <span class="flex-none font-mono text-xs tabular-nums text-ink-soft">{{ libraryStats(item.data) }}</span>
            </div>
          </div>

          <div class="mt-1 border-t border-line px-4 py-4 sm:px-6 sm:pt-4 sm:pb-5">
            <h2 class="mb-2.5 lm-t-base font-semibold text-ink">{{ t('firstRun.sidecar.title', {}) }}</h2>
            <div class="flex flex-col gap-2">
              <button
                type="button"
                class="flex min-h-[46px] w-full items-center justify-between rounded-[10px] border px-3.5 py-2 text-left transition-colors"
                :class="gate.sidecarMode === 'alongside' ? 'border-accent-border bg-accent-soft' : 'border-line bg-transparent hover:bg-hover'"
                :aria-pressed="gate.sidecarMode === 'alongside'"
                :title="t('firstRun.sidecar.alongside.description', {})"
                data-testid="startup-sidecar-alongside"
                @click="onSidecarModeChange('alongside')"
              >
                <span class="flex items-center gap-2.5 lm-t-base font-medium text-ink">
                  <span class="grid size-[17px] flex-none place-items-center rounded-full border-[1.5px]" :class="gate.sidecarMode === 'alongside' ? 'border-accent' : 'border-line-bright'">
                    <span v-if="gate.sidecarMode === 'alongside'" class="size-[9px] rounded-full bg-accent" />
                  </span>
                  {{ t('firstRun.sidecar.alongside.label', {}) }}
                </span>
              </button>

              <div
                class="rounded-[10px] border px-3.5 pb-3"
                :class="gate.sidecarMode === 'centralized' ? 'border-accent-border bg-accent-soft' : 'border-line bg-transparent'"
              >
                <button
                  type="button"
                  class="flex h-[46px] w-full items-center justify-between text-left"
                  :aria-pressed="gate.sidecarMode === 'centralized'"
                  :title="t('firstRun.sidecar.centralized.description', {})"
                  data-testid="startup-sidecar-centralized"
                  @click="onSidecarModeChange('centralized')"
                >
                  <span class="flex items-center gap-2.5 lm-t-base font-medium text-ink">
                    <span class="grid size-[17px] flex-none place-items-center rounded-full border-[1.5px]" :class="gate.sidecarMode === 'centralized' ? 'border-accent' : 'border-line-bright'">
                      <span v-if="gate.sidecarMode === 'centralized'" class="size-[9px] rounded-full bg-accent" />
                    </span>
                    {{ t('firstRun.sidecar.centralized.label', {}) }}
                  </span>
                </button>
                <input
                  v-if="gate.sidecarMode === 'centralized'"
                  :value="gate.sidecarPath"
                  type="text"
                  :placeholder="t('firstRun.sidecar.centralized.pathPlaceholder', {})"
                  class="ml-0 h-9 w-[calc(100%-1.75rem)] rounded-lg border border-line-strong bg-[var(--lm-input)] px-3 font-mono text-xs text-ink outline-none focus:border-accent sm:ml-7 sm:w-[calc(100%-1.75rem)]"
                  data-testid="startup-sidecar-path"
                  @input="gate.setSidecarDraft('centralized', ($event.target as HTMLInputElement).value)"
                >
              </div>
            </div>
          </div>

          <p
            v-if="gate.startError"
            class="border-t border-line px-4 pt-2.5 text-xs text-danger sm:px-6"
            :title="gate.startErrorDetail"
            role="alert"
            data-testid="startup-start-error"
          >{{ gate.startError }}</p>

          <footer class="flex flex-col gap-3 border-t border-line px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-6">
            <span class="font-mono text-xs tabular-nums text-ink-soft">{{ gate.info ? libraryStats({ file_count: gate.info.file_count ?? 0, total_bytes: gate.info.total_bytes ?? 0 }) : '—' }}</span>
            <div class="flex items-center justify-end gap-2.5 max-[640px]:[&>button]:min-h-[44px]">
              <button
                type="button"
                class="h-9 flex-none rounded-[9px] border border-line-strong bg-surface px-3.5 text-xs font-medium text-ink-soft hover:bg-hover disabled:opacity-50"
                :disabled="gate.starting"
                data-testid="startup-defer"
                @click="gate.startScan(true)"
              >{{ t('firstRun.actions.defer', {}) }}</button>
              <button
                type="button"
                class="h-9 flex-none rounded-[9px] bg-accent px-5 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
                :disabled="gate.starting || (Boolean(gate.info) && !hasAnyValidRoot)"
                :title="!hasAnyValidRoot && gate.info ? t('firstRun.rootMissing', {}) : undefined"
                data-testid="startup-start"
                @click="gate.startScan(false)"
              >{{ t('firstRun.actions.start', {}) }}</button>
            </div>
          </footer>
        </section>
      </div>
    </main>
  </div>
</template>

<style scoped>
.lm-welcome-title {
  font-size: var(--lm-fs-h1);
}

@media (max-width: 640px) {
  .lm-welcome-title {
    font-size: var(--lm-fs-detail);
  }
}
</style>
