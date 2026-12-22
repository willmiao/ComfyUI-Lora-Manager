<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { X } from '@lucide/vue'
import {
  fetchCivitaiVersionById,
  fetchCivitaiVersionsWithSource,
  fetchDownloadRouting,
  fetchLoraRoots,
  fetchModelSourceFiles,
  type DownloadRoutingDecision,
} from '@/api/lora'
import {
  insertPastedUrls,
  buildCivitaiDownloadBody,
  buildExternalDownloadBody,
  defaultFileForVersion,
  fileRoutingGroup,
  filterWeightFiles,
  needsFileStepForVersion,
  parseDownloadBatchUrls,
  resolveLinkedFile,
  sanitizeRelativeSubfolder,
  versionBadges,
  type ParsedDownloadUrl,
  type VersionFile,
  type WizardVersion,
} from '@/features/download/downloadWizard'
import { batchSummaryState, downloadWizardState, type DownloadJobSpec } from '@/features/download/downloadUiState'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import { formatFileSize } from '@/lib/format'
import { t } from '@/i18n'


type StepKey = 'urls' | 'review' | 'files' | 'destination' | 'confirm'

interface ReviewItem {
  key: string
  parsed: ParsedDownloadUrl
  enabled: boolean
  loading: boolean
  error: string
  title: string
  versions: WizardVersion[]
  selectedVersionId: number | null
  selectedFile: VersionFile | null
  externalFiles: Array<{ filename: string; size?: number | null }>
  selectedExternalFilename: string
}

const urlText = ref('')
const urlErrors = ref<Array<{ line: string; error: string }>>([])
const destination = reactive({ useDefaultPath: false, rootPath: '', subfolder: '' })
const roots = ref<string[]>([])
const rootTouched = ref(false)
const routing = ref<DownloadRoutingDecision | null>(null)
const step = ref<StepKey>('urls')
const reviewItems = ref<ReviewItem[]>([])

let loadGeneration = 0
let wizardNavEpoch = 0

const stepLabels = computed(() => [
  { key: 'urls' as StepKey, testId: 'dl-step-url', label: t('webui.download.wizard.stepUrl', {}, 'URL') },
  { key: 'review' as StepKey, testId: 'dl-step-review', label: t('webui.download.wizard.stepReview', {}, 'Review') },
  { key: 'files' as StepKey, testId: 'dl-step-files', label: t('webui.download.wizard.stepFile', {}, 'File') },
  { key: 'destination' as StepKey, testId: 'dl-step-destination', label: t('webui.download.wizard.stepDestination', {}, 'Destination') },
  { key: 'confirm' as StepKey, testId: 'dl-step-summary', label: t('webui.download.wizard.stepSummary', {}, 'Summary') },
])

function versionTitle(version: WizardVersion | undefined, fallbackId?: string): string {
  if (!version) return `Model ${fallbackId || ''}`.trim()
  const modelObj = version['model'] as { name?: unknown } | undefined
  if (typeof modelObj?.name === 'string' && modelObj.name) return modelObj.name
  if (version.name) return version.name
  return `Model ${fallbackId || version.id}`
}

function versionSizeLabel(version: WizardVersion): string {
  const modelSize = version['modelSizeKB']
  const primary = defaultFileForVersion(version)
  const sizeKB = (typeof modelSize === 'number' && modelSize > 0 ? modelSize : 0) || primary?.sizeKB || 0
  return sizeKB > 0 ? formatFileSize(sizeKB * 1024) : ''
}

function selectedVersionFor(item: ReviewItem): WizardVersion | null {
  return item.versions.find((v) => v.id === item.selectedVersionId || Number(v.id) === Number(item.selectedVersionId)) || item.versions[0] || null
}

function selectVersion(item: ReviewItem, version: WizardVersion): void {
  item.selectedVersionId = version.id
  item.selectedFile = defaultFileForVersion(version)
  if (item.error.startsWith('Linked file') || item.error.startsWith('File ')) item.error = ''
  item.parsed.fileId = null
}

function toggleItemEnabled(item: ReviewItem, event: Event): void {
  item.enabled = (event.target as HTMLInputElement).checked
}

const activeSelectedItems = computed(() =>
  reviewItems.value.filter(
    (it) =>
      it.enabled &&
      !it.loading &&
      !it.error &&
      (it.parsed.family === 'external' ? Boolean(it.selectedExternalFilename) : Boolean(selectedVersionFor(it))),
  ),
)

function itemNeedsFileStep(item: ReviewItem): boolean {
  if (item.parsed.family === 'external') return item.externalFiles.length > 0
  const version = selectedVersionFor(item)
  return version ? needsFileStepForVersion(version, item.parsed.fileId) : false
}

const showFileStep = computed(() => activeSelectedItems.value.some((item) => itemNeedsFileStep(item)))
const fileStepItems = computed(() => activeSelectedItems.value.filter((item) => itemNeedsFileStep(item)))

const reviewNextDisabled = computed(
  () => activeSelectedItems.value.length === 0 || reviewItems.value.some((i) => i.enabled && i.loading),
)

const availableRoots = computed<string[]>(() => {
  const list = [...roots.value]
  if (routing.value?.resolved_root && !list.includes(routing.value.resolved_root)) {
    list.unshift(routing.value.resolved_root)
  }
  if (destination.rootPath && !list.includes(destination.rootPath)) {
    list.push(destination.rootPath)
  }
  return list
})

const subfolderClean = computed(() => sanitizeRelativeSubfolder(destination.subfolder))

const targetPreview = computed(() => {
  if (destination.useDefaultPath) {
    return routing.value?.resolved_root ? `${routing.value.resolved_root} (default rules)` : t('webui.download.wizard.defaultPathLabel', {}, 'Default download path')
  }
  return `${destination.rootPath}${subfolderClean.value ? '/' + subfolderClean.value : ''}`
})

const finalJobs = computed<DownloadJobSpec[]>(() => {
  const dest = {
    useDefaultPath: destination.useDefaultPath,
    rootPath: destination.rootPath,
    subfolder: destination.subfolder,
  }
  const jobs: DownloadJobSpec[] = []
  for (const item of activeSelectedItems.value) {
    if (item.parsed.family === 'external') {
      jobs.push({
        key: `${item.key}:${item.selectedExternalFilename}`,
        label: `${item.parsed.repo || item.title} · ${item.selectedExternalFilename}`,
        endpoint: 'source' as const,
        body: buildExternalDownloadBody({
          platform: item.parsed.platform || 'huggingface',
          repo: item.parsed.repo || '',
          filename: item.selectedExternalFilename,
          revision: item.parsed.revision,
          destination: dest,
          downloadId: '',
        }),
      })
    } else {
      const version = selectedVersionFor(item)
      if (!version) continue
      jobs.push({
        key: `${item.key}:${version.id}`,
        label: `${item.title} — ${version.name || String(version.id)}`,
        endpoint: 'civitai' as const,
        earlyAccessUrl: `https://civitai.com/models/${item.parsed.modelId || ''}?modelVersionId=${version.id}`,
        body: buildCivitaiDownloadBody({
          modelId: item.parsed.modelId,
          modelVersionId: version.id,
          file: item.selectedFile || defaultFileForVersion(version),
          destination: dest,
          downloadId: '',
          source: item.parsed.source,
        }),
      })
    }
  }
  return jobs
})

const nextDisabled = computed(() => {
  if (step.value === 'review') return reviewNextDisabled.value
  if (step.value === 'destination') return !destination.useDefaultPath && !destination.rootPath
  return false
})

const backDisabled = computed(() => step.value === 'urls')

async function loadReviewItems(): Promise<void> {
  const generation = ++loadGeneration
  await Promise.all(
    reviewItems.value.map(async (item) => {
      try {
        if (item.parsed.family === 'external') {
          item.externalFiles = await fetchModelSourceFiles(
            item.parsed.platform || 'huggingface',
            item.parsed.repo || '',
            item.parsed.revision || '',
          )
          item.selectedExternalFilename =
            (item.parsed.preselectFilename && item.externalFiles.some((f) => f.filename === item.parsed.preselectFilename)
              ? item.parsed.preselectFilename
              : item.externalFiles[0]?.filename) || ''
          item.title = item.parsed.repo || item.parsed.rawUrl
          return
        }
        if (item.parsed.modelId) {
          const raw = await fetchCivitaiVersionsWithSource(item.parsed.modelId, item.parsed.source)
          item.versions = raw as unknown as WizardVersion[]
          const chosen =
            (item.parsed.modelVersionId
              ? item.versions.find((v) => String(v.id) === String(item.parsed.modelVersionId))
              : undefined) || item.versions[0]
          if (chosen) {
            item.selectedVersionId = Number(chosen.id)
            const linked = resolveLinkedFile(chosen, item.parsed.fileId)
            item.selectedFile = linked.file || defaultFileForVersion(chosen)
            if (linked.error) item.error = linked.error
          }
          item.title = versionTitle(chosen || item.versions[0], item.parsed.modelId)
        } else if (item.parsed.modelVersionId) {
          const raw = await fetchCivitaiVersionById(item.parsed.modelVersionId)
          item.parsed.modelId = raw.modelId != null ? String(raw.modelId) : undefined
          item.versions = [raw as unknown as WizardVersion]
          const version = item.versions[0]!
          item.selectedVersionId = Number(version.id)
          item.title = versionTitle(version, item.parsed.modelVersionId)
          const linked = resolveLinkedFile(version, item.parsed.fileId)
          item.selectedFile = linked.file || defaultFileForVersion(version)
          if (linked.error) item.error = linked.error
        }
      } catch (e) {
        item.error = (e as Error)?.message || t('webui.download.wizard.loadModelError', {}, 'Failed to load model info')
      } finally {
        if (generation === loadGeneration) item.loading = false
      }
    }),
  )
}

function handleUrlsNext(): void {
  const { items, errors } = parseDownloadBatchUrls(urlText.value)
  if (errors.length || !items.length) {
    urlErrors.value = errors.length
      ? errors
      : [{ line: urlText.value.trim(), error: t('webui.download.wizard.enterUrlError', {}, 'Enter at least one download URL') }]
    return
  }
  urlErrors.value = []
  reviewItems.value = items.map((parsed) => ({
    key: parsed.rawUrl,
    parsed: { ...parsed },
    enabled: true,
    loading: true,
    error: '',
    title: parsed.repo || parsed.rawUrl,
    versions: [],
    selectedVersionId: null,
    selectedFile: null,
    externalFiles: [],
    selectedExternalFilename: '',
  }))
  step.value = 'review'
  const navEpoch = wizardNavEpoch
  const pendingAdvance = downloadWizardState.autoAdvance
  void loadReviewItems().then(() => {
    if (navEpoch !== wizardNavEpoch || !downloadWizardState.open || step.value !== 'review') return
    if (pendingAdvance === 'review') {
      downloadWizardState.autoAdvance = ''
      return
    }
    if (pendingAdvance !== 'files') return
    downloadWizardState.autoAdvance = ''
    if (!activeSelectedItems.value.length) return
    if (showFileStep.value) step.value = 'files'
    else {
      step.value = 'destination'
      void prepareDestination()
    }
  })
}


async function prepareDestination(): Promise<void> {
  const firstCivitai = activeSelectedItems.value.find((it) => it.parsed.family === 'civitai')
  let payload: Parameters<typeof fetchDownloadRouting>[0]
  if (firstCivitai) {
    const v = selectedVersionFor(firstCivitai)
    const typeStr = String(v?.type || '').toLowerCase()
    const modelType = typeStr.includes('checkpoint') ? 'checkpoint' : typeStr.includes('unet') ? 'unet' : 'lora'
    payload = {
      model_type: modelType,
      base_model: v?.baseModel || '',
      file_types: v ? filterWeightFiles(v).map((f) => f.type || 'Model') : ['Model'],
      tags: v && Array.isArray(v.modelTags) ? v.modelTags : [],
      selected_file_type: firstCivitai.selectedFile?.type || null,
    }
  } else {
    payload = { model_type: 'lora', base_model: '', file_types: ['Model'] }
  }
  try {
    routing.value = await fetchDownloadRouting(payload)
  } catch {
    routing.value = null
  }
  if (rootTouched.value) return
  if (routing.value?.resolved_root) {
    destination.rootPath = routing.value.resolved_root
  } else if (!destination.rootPath) {
    destination.rootPath = roots.value[0] || ''
  }
}

function handleNext(): void {
  if (step.value === 'urls') {
    handleUrlsNext()
  } else if (step.value === 'review') {
    if (showFileStep.value) {
      step.value = 'files'
    } else {
      step.value = 'destination'
      void prepareDestination()
    }
  } else if (step.value === 'files') {
    step.value = 'destination'
    void prepareDestination()
  } else if (step.value === 'destination') {
    step.value = 'confirm'
  }
}

function handleBack(): void {
  wizardNavEpoch++
  if (step.value === 'review') step.value = 'urls'
  else if (step.value === 'files') step.value = 'review'
  else if (step.value === 'destination') step.value = showFileStep.value ? 'files' : 'review'
  else if (step.value === 'confirm') step.value = 'destination'
}

function weightFilesFor(item: ReviewItem): VersionFile[] {
  const version = selectedVersionFor(item)
  return version ? filterWeightFiles(version) : []
}

function startDownloads(): void {
  const jobs = [...finalJobs.value]
  downloadWizardState.close()
  void runBatchDownloadJobs(jobs)
}

function resetWizard(): void {
  loadGeneration++
  urlText.value = downloadWizardState.initialUrls || ''
  urlErrors.value = []
  reviewItems.value = []
  routing.value = null
  roots.value = []
  destination.useDefaultPath = false
  destination.rootPath = ''
  destination.subfolder = downloadWizardState.initialFolder || ''
  step.value = 'urls'
  rootTouched.value = false
  fetchLoraRoots()
    .then((r) => {
      roots.value = r.roots || []
      if (!destination.rootPath) destination.rootPath = roots.value[0] || ''
    })
    .catch(() => {})
}

const urlTextareaEl = ref<HTMLTextAreaElement | null>(null)

function focusUrlTextarea(): void {
  void nextTick(() => {
    if (!downloadWizardState.open || step.value !== 'urls') return
    const el = urlTextareaEl.value
    if (el) {
      el.focus({ preventScroll: true })
      const end = el.value.length
      try { el.setSelectionRange(end, end) } catch { /* ignore selection errors */ }
    }
  })
}

function startWizardFlow(): void {
  resetWizard()
  if (downloadWizardState.autoAdvance) {
    void nextTick(() => handleUrlsNext())
  } else {
    focusUrlTextarea()
  }
}

watch(
  () => downloadWizardState.open,
  (isOpen, wasOpen) => {
    if (isOpen && !wasOpen) startWizardFlow()
    if (!isOpen) downloadWizardState.autoAdvance = ''
  },
)

watch(step, (next) => {
  if (next === 'urls') focusUrlTextarea()
})

function onUrlPaste(event: ClipboardEvent): void {
  const pasted = event.clipboardData?.getData('text') || ''
  if (!pasted.trim()) return
  const el = urlTextareaEl.value
  const start = el ? el.selectionStart : urlText.value.length
  const end = el ? el.selectionEnd : urlText.value.length
  const next = insertPastedUrls(urlText.value, start, end, pasted)
  event.preventDefault()
  urlText.value = next.value
  urlErrors.value = []
  if (el) {
    el.value = next.value
    el.setSelectionRange(next.caret, next.caret)
  }
  void nextTick(() => {
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(next.caret, next.caret)
  })
}

function onKeydown(event: KeyboardEvent): void {
  if (!downloadWizardState.open) return
  if (event.key === 'Escape') {
    if (event.defaultPrevented) return
    event.preventDefault()
    event.stopImmediatePropagation()
    downloadWizardState.close()
    return
  }
  if (event.key === 'Tab') {
    const root = document.querySelector<HTMLElement>('[data-testid="download-wizard"]')
    if (!root) return
    const focusables = Array.from(root.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]'))
    if (!focusables.length) return
    const first = focusables[0]!
    const last = focusables[focusables.length - 1]!
    const active = document.activeElement
    if (event.shiftKey && (active === first || !root.contains(active))) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && (active === last || !root.contains(active))) { event.preventDefault(); first.focus() }
  }
}

onMounted(() => {
  if (downloadWizardState.open) startWizardFlow()
  window.addEventListener('keydown', onKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="downloadWizardState.open"
      class="fixed inset-0 z-[120] grid place-items-center bg-black/55 p-4 backdrop-blur-[2px]"
      data-testid="download-wizard-overlay"
      @pointerdown.self="downloadWizardState.close()"
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="download-wizard"
        class="flex max-h-[92vh] w-[720px] max-w-full flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-ink shadow-[var(--lm-menu-shadow)]"
      >
        <!-- Header + Stepper -->
        <div class="border-b border-line px-5 pb-4 pt-4">
          <div class="flex items-center justify-between">
            <h2 class="text-base font-semibold text-ink-strong">
              {{ t('webui.download.wizard.title', {}, 'Download models') }}
            </h2>
            <button
              type="button"
              class="rounded-md p-1 text-ink-soft hover:bg-hover hover:text-ink"
              :aria-label="t('webui.download.wizard.close', {}, 'Close')"
              data-testid="dl-close"
              @click="downloadWizardState.close()"
            >
              <X :size="18" />
            </button>
          </div>
          <ol class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-soft">
            <li
              v-for="(s, idx) in stepLabels"
              :key="s.key"
              :data-testid="s.testId"
              :class="step === s.key ? 'text-accent font-semibold' : ''"
            >
              {{ idx + 1 }}. {{ s.label }}
            </li>
          </ol>
        </div>

        <!-- Body -->
        <div class="min-h-[260px] flex-1 overflow-y-auto px-5 py-4">
          <!-- Step 1: URLs -->
          <div v-if="step === 'urls'" class="space-y-3">
            <textarea
              ref="urlTextareaEl"
              v-model="urlText"
              data-testid="dl-url-textarea"
              @paste="onUrlPaste"
              rows="5"
              :placeholder="t('webui.download.wizard.urlPlaceholder', {}, 'https://civitai.com/models/… (one or more URLs)')"
              class="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-accent-border"
            ></textarea>
            <p class="text-xs text-ink-soft">
              {{
                t(
                  'webui.download.wizard.urlHint',
                  {},
                  'Supported: CivitAI, CivArchive, Hugging Face and ModelScope URLs. Use one source family (CivitAI/CivArchive or external repositories) per batch.',
                )
              }}
            </p>
            <div v-if="urlErrors.length" class="space-y-1">
              <p v-for="(e, idx) in urlErrors" :key="idx" data-testid="dl-url-error" class="text-xs text-danger">
                {{ e.line ? `${e.line}: ` : '' }}{{ e.error }}
              </p>
            </div>
          </div>

          <!-- Step 2: Review -->
          <div v-else-if="step === 'review'" class="space-y-3">
            <div
              v-for="item in reviewItems"
              :key="item.key"
              class="rounded-xl border border-line p-3"
              data-testid="dl-review-item"
              :data-key="item.key"
            >
              <div class="flex items-start gap-2">
                <input
                  type="checkbox"
                  class="mt-1"
                  :checked="item.enabled"
                  data-testid="dl-item-enabled"
                  :data-key="item.key"
                  :aria-label="t('webui.download.wizard.enableItem', {}, 'Include in batch')"
                  @change="toggleItemEnabled(item, $event)"
                />
                <div class="min-w-0 flex-1">
                  <div class="font-medium text-ink-strong">{{ item.title }}</div>
                  <div class="truncate text-xs text-ink-soft">{{ item.parsed.rawUrl }}</div>
                </div>
              </div>

              <div v-if="item.loading" data-testid="dl-review-loading" class="mt-2 text-xs text-ink-soft">
                {{ t('webui.download.wizard.loading', {}, 'Loading…') }}
              </div>
              <p v-if="item.error" data-testid="dl-review-error" class="mt-2 text-xs text-danger">{{ item.error }}</p>

              <div v-if="item.parsed.family === 'civitai' && item.versions.length" class="mt-3 grid gap-2 sm:grid-cols-2">
                <button
                  v-for="v in item.versions"
                  :key="v.id"
                  type="button"
                  data-testid="dl-version-card"
                  :data-version-id="v.id"
                  :aria-pressed="item.selectedVersionId === v.id"
                  :class="[
                    'rounded-lg border p-2 text-left transition-colors',
                    item.selectedVersionId === v.id ? 'border-accent-border bg-accent-soft' : 'border-line',
                  ]"
                  @click="selectVersion(item, v)"
                >
                  <div class="flex flex-wrap items-center justify-between gap-1">
                    <span class="font-medium text-ink-strong">{{ v.name || String(v.id) }}</span>
                    <span v-if="versionSizeLabel(v)" class="text-xs text-ink-soft">{{ versionSizeLabel(v) }}</span>
                  </div>
                  <div class="text-xs text-ink-soft">{{ v.baseModel || '' }}</div>
                  <div v-if="versionBadges(v).length" class="mt-1.5 flex flex-wrap gap-1">
                    <span
                      v-for="b in versionBadges(v)"
                      :key="b.kind"
                      :data-testid="'dl-badge-' + b.kind"
                      class="rounded bg-hover px-1.5 py-0.5 text-[11px] text-ink-soft"
                    >
                      {{ b.label }}
                    </span>
                  </div>
                </button>
              </div>

              <div v-else-if="item.parsed.family === 'external' && item.selectedExternalFilename" class="mt-2 text-xs text-ink-soft">
                {{ item.selectedExternalFilename }}
              </div>
            </div>
          </div>

          <!-- Step 3: File -->
          <div v-else-if="step === 'files'" class="space-y-4">
            <div v-for="item in fileStepItems" :key="item.key" class="space-y-2">
              <div class="font-medium text-ink-strong">{{ item.title }}</div>
              <div class="grid gap-2 sm:grid-cols-2">
                <template v-if="item.parsed.family === 'external'">
                  <button
                    v-for="f in item.externalFiles"
                    :key="f.filename"
                    type="button"
                    data-testid="dl-file-card"
                    :data-file="f.filename"
                    :aria-pressed="item.selectedExternalFilename === f.filename"
                    :class="[
                      'rounded-lg border p-2 text-left',
                      item.selectedExternalFilename === f.filename ? 'border-accent-border bg-accent-soft' : 'border-line',
                    ]"
                    @click="item.selectedExternalFilename = f.filename"
                  >
                    <div class="break-all text-sm font-medium text-ink-strong">{{ f.filename }}</div>
                    <div class="text-xs text-ink-soft">{{ formatFileSize(f.size) }}</div>
                  </button>
                </template>
                <template v-else>
                  <button
                    v-for="f in weightFilesFor(item)"
                    :key="String(f.id)"
                    type="button"
                    data-testid="dl-file-card"
                    :data-file-id="String(f.id)"
                    :aria-pressed="item.selectedFile?.id === f.id"
                    :class="[
                      'rounded-lg border p-2 text-left',
                      item.selectedFile?.id === f.id ? 'border-accent-border bg-accent-soft' : 'border-line',
                    ]"
                    @click="item.selectedFile = f"
                  >
                    <div class="flex flex-wrap items-center justify-between gap-1">
                      <span class="break-all text-sm font-medium text-ink-strong">{{ f.name }}</span>
                      <span data-testid="dl-file-group" class="rounded bg-hover px-1.5 py-0.5 text-[11px] text-ink-soft">
                        {{ fileRoutingGroup(f) === 'diffusion' ? t('webui.download.wizard.groupDiffusion', {}, 'Diffusion') : t('webui.download.wizard.groupModel', {}, 'Model') }}
                      </span>
                    </div>
                    <div class="text-xs text-ink-soft">
                      {{ f.type || 'Model' }}<span v-if="f.sizeKB"> · {{ formatFileSize(f.sizeKB * 1024) }}</span>
                    </div>
                  </button>
                </template>
              </div>
            </div>
          </div>

          <!-- Step 4: Destination -->
          <div v-else-if="step === 'destination'" class="space-y-4">
            <div class="space-y-1.5">
              <label class="block text-xs font-medium text-ink-soft" for="dl-root-select">
                {{ t('webui.download.wizard.rootLabel', {}, 'Model root folder') }}
              </label>
              <select
                id="dl-root-select"
                v-model="destination.rootPath"
                @change="rootTouched = true"
                data-testid="dl-root-select"
                :disabled="destination.useDefaultPath"
                class="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink disabled:opacity-60"
              >
                <option v-if="!availableRoots.length" value="" disabled>
                  {{ t('webui.download.wizard.noRoots', {}, 'No model roots configured') }}
                </option>
                <option v-for="r in availableRoots" :key="r" :value="r">{{ r }}</option>
              </select>
            </div>

            <label class="flex items-center gap-2 text-sm text-ink">
              <input v-model="destination.useDefaultPath" type="checkbox" data-testid="dl-use-default" />
              <span>{{ t('webui.download.wizard.useDefaultPath', {}, 'Use default path') }}</span>
            </label>

            <div class="space-y-1.5">
              <label class="block text-xs font-medium text-ink-soft" for="dl-subfolder-input">
                {{ t('webui.download.wizard.subfolderLabel', {}, 'Subfolder') }}
              </label>
              <input
                id="dl-subfolder-input"
                v-model="destination.subfolder"
                data-testid="dl-subfolder-input"
                :disabled="destination.useDefaultPath"
                :placeholder="t('webui.download.wizard.subfolderPlaceholder', {}, 'Optional relative subfolder e.g. Flux.1 D/style')"
                class="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink disabled:opacity-60"
              />
            </div>

            <div v-if="routing" class="space-y-2 rounded-xl border border-line bg-hover/40 p-3 text-xs">
              <div class="flex items-center gap-2">
                <span class="text-ink-soft">{{ t('webui.download.wizard.routingKind', {}, 'Routing root kind:') }}</span>
                <code data-testid="dl-routing-kind" class="font-semibold text-ink-strong">{{ routing.root_kind }}</code>
              </div>
              <div v-if="routing.is_diffusion_model || routing.root_kind === 'unet'" data-testid="dl-routing-lock" class="text-accent">
                {{ t('webui.download.wizard.routingLock', {}, 'Diffusion model files route to diffusion model roots') }}
              </div>
              <p v-if="routing.disabled" class="text-ink-soft">{{ routing.reason }}</p>
            </div>

            <div class="space-y-1">
              <div class="text-xs text-ink-soft">{{ t('webui.download.wizard.targetPreviewLabel', {}, 'Target preview') }}</div>
              <code data-testid="dl-target-preview" class="block break-all rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink-strong">
                {{ targetPreview }}
              </code>
            </div>
          </div>

          <!-- Step 5: Confirm -->
          <div v-else class="space-y-3">
            <div class="text-sm font-medium text-ink-strong">
              {{ t('webui.download.wizard.confirmTitle', {}, 'Ready to download') }}
            </div>
            <ul data-testid="dl-confirm-list" class="space-y-2">
              <li
                v-for="j in finalJobs"
                :key="j.key"
                data-testid="dl-confirm-item"
                class="rounded-xl border border-line p-3 text-sm"
              >
                <div class="font-medium text-ink-strong">{{ j.label }}</div>
                <div class="mt-1 text-xs text-ink-soft">{{ targetPreview }}</div>
              </li>
            </ul>
          </div>
        </div>

        <!-- Footer -->
        <div class="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
          <div class="flex items-center gap-2">
            <button
              v-show="step !== 'urls'"
              type="button"
              data-testid="dl-back"
              :disabled="backDisabled"
              class="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover disabled:opacity-50"
              @click="handleBack"
            >
              {{ t('webui.download.wizard.back', {}, 'Back') }}
            </button>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              data-testid="dl-close"
              class="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink-soft hover:bg-hover hover:text-ink"
              @click="downloadWizardState.close()"
            >
              {{ t('webui.download.wizard.close', {}, 'Close') }}
            </button>
            <button
              v-if="step !== 'confirm'"
              type="button"
              data-testid="dl-next"
              :disabled="nextDisabled"
              class="rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
              @click="handleNext"
            >
              {{ step === 'destination' ? t('webui.download.wizard.reviewSummary', {}, 'Review summary') : t('webui.download.wizard.next', {}, 'Next') }}
            </button>
            <button
              v-else
              type="button"
              data-testid="dl-start-downloads"
              :disabled="!finalJobs.length || batchSummaryState.running"
              class="rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
              @click="startDownloads"
            >
              {{ t('webui.download.wizard.downloadCount', { count: finalJobs.length }, 'Download {count} item(s)') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
