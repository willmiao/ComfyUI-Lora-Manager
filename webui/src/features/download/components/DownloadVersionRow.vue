<script setup lang="ts">
import { computed } from 'vue'
import { ChevronDown } from '@lucide/vue'
import {
  activeRoutingGroupForSelection,
  defaultFileForVersion,
  downloadedFileIdsForVersion,
  fileRoutingGroup,
  filterWeightFiles,
  isDownloadAllowedVersion,
  isFileCheckboxDisabled,
  isVersionSelectableForBatch,
  remainingWeightFiles,
  versionBadges,
  type VersionFile,
  type WizardVersion,
} from '@/features/download/downloadWizard'
import { formatFileSize } from '@/lib/format'
import { t } from '@/i18n'

const props = defineProps<{
  version: WizardVersion
  chosen: boolean
  itemEnabled: boolean
  sharedBaseModel: string
  filesExpanded: boolean
  selectedFileIds: Array<string | number>
}>()

const emit = defineEmits<{
  toggleVersion: []
  toggleFilesExpanded: []
  toggleFile: [file: VersionFile]
  selectAllInGroup: []
}>()

const canSelect = computed(() => isVersionSelectableForBatch(props.version))
const downloadAllowed = computed(() => isDownloadAllowedVersion(props.version))
const disabled = computed(() => !props.itemEnabled || !canSelect.value)
const badges = computed(() => versionBadges(props.version))
const weights = computed(() => filterWeightFiles(props.version))
const weightCount = computed(() => weights.value.length)

const sizeLabel = computed(() => {
  const modelSize = props.version['modelSizeKB']
  const primary = defaultFileForVersion(props.version)
  const sizeKB = (typeof modelSize === 'number' && modelSize > 0 ? modelSize : 0) || primary?.sizeKB || 0
  return sizeKB > 0 ? formatFileSize(sizeKB * 1024) : ''
})

const checkboxTitle = computed(() =>
  canSelect.value
    ? t('webui.download.wizard.toggleVersionMulti', {})
    : (!downloadAllowed.value ? t('webui.detail.versions.onsiteOnly', {}) : t('modals.download.alreadyInLibrary', {})),
)

const hasEmptySelection = computed(
  () =>
    props.chosen &&
    weightCount.value > 0 &&
    props.selectedFileIds.length === 0 &&
    remainingWeightFiles(props.version).length > 0,
)

const selectedSet = computed(() => new Set(props.selectedFileIds.map(String)))

const activeGroupLabel = computed(() => {
  const group = activeRoutingGroupForSelection(props.version, props.selectedFileIds)
  if (!group) return ''
  return group === 'diffusion'
    ? t('webui.download.wizard.groupDiffusion', {})
    : t('settings.aiProvider.model', {})
})

function wizardBadgeClass(kind: string): string {
  switch (kind) {
    case 'library': return 'lm-badge lm-badge-library'
    case 'ea': return 'lm-badge lm-badge-ea'
    case 'paid': return 'lm-badge lm-badge-paid'
    default: return 'lm-badge lm-badge-muted'
  }
}

function isFileChecked(f: VersionFile): boolean {
  return selectedSet.value.has(String(f.id))
}

function isFileLocal(f: VersionFile): boolean {
  return downloadedFileIdsForVersion(props.version).has(String(f.id))
}

function fileDisabled(f: VersionFile): boolean {
  return isFileCheckboxDisabled(props.version, f, props.selectedFileIds)
}

function fileMetaStr(f: VersionFile, key: string): string {
  const m = f.metadata as Record<string, unknown> | undefined
  const v = m?.[key]
  return v !== undefined && v !== null && v !== '' ? String(v) : ''
}

function fileFormatLabel(f: VersionFile): string {
  return fileMetaStr(f, 'format') || (f.format ? String(f.format) : '')
}

function fileGroupLabel(f: VersionFile): string {
  return fileRoutingGroup(f) === 'diffusion'
    ? t('webui.download.wizard.groupDiffusion', {})
    : t('settings.aiProvider.model', {})
}

function fileLockTitle(f: VersionFile): string | undefined {
  if (!fileDisabled(f) || isFileLocal(f)) return undefined
  const group = activeRoutingGroupForSelection(props.version, props.selectedFileIds)
  if (group === 'diffusion') return t('webui.download.wizard.groupDiffusionHint', {})
  if (group === 'model') return t('webui.download.wizard.groupModelHint', {})
  return undefined
}
</script>

<template>
  <div
    class="rounded-lg border transition-colors"
    :class="chosen ? 'border-accent-border bg-accent-soft' : 'border-line bg-surface'"
    data-testid="dl-version-row"
    :data-selected="chosen ? 'true' : 'false'"
  >
    <div
      class="flex items-center gap-2.5 rounded-lg px-3 py-2"
      :class="[disabled ? 'cursor-not-allowed' : 'cursor-pointer', filesExpanded ? 'rounded-b-none' : '']"
      data-testid="dl-version-card"
      :data-version-id="version.id"
      :aria-pressed="chosen"
      :data-disabled="disabled ? 'true' : 'false'"
      @click="emit('toggleVersion')"
    >
      <input
        type="checkbox"
        class="size-4 flex-none accent-accent disabled:opacity-50"
        :checked="chosen"
        :disabled="disabled"
        :aria-label="String(version.name || version.id)"
        data-testid="dl-version-checkbox"
        :data-checkbox-version-id="String(version.id)"
        :title="checkboxTitle"
        @click.stop
        @change="emit('toggleVersion')"
      />
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="flex min-w-0 flex-wrap items-center gap-1.5">
            <span class="lm-t-base font-medium text-ink-strong">{{ version.name || String(version.id) }}</span>
            <span
              v-for="b in badges"
              :key="b.kind"
              :data-testid="'dl-badge-' + b.kind"
              :class="wizardBadgeClass(b.kind)"
            >{{ b.label }}</span>
          </span>
          <span class="flex shrink-0 items-center gap-2.5 lm-t-label text-ink-soft">
            <span v-if="!sharedBaseModel && version.baseModel" class="text-muted">{{ version.baseModel }}</span>
            <button
              v-if="weightCount > 1"
              type="button"
              class="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 lm-t-micro font-medium text-ink-soft hover:bg-hover hover:text-accent disabled:pointer-events-none disabled:opacity-50"
              :class="filesExpanded ? 'bg-hover text-accent' : 'bg-surface-2/80'"
              :title="t('webui.download.wizard.chooseFilesForVersion', {})"
              :aria-expanded="filesExpanded"
              :disabled="!itemEnabled || !canSelect"
              data-testid="dl-version-files-toggle"
              :data-version-files-toggle="String(version.id)"
              @click.stop="emit('toggleFilesExpanded')"
            >
              <span class="font-mono">{{ weightCount }}</span>
              <span>{{ t('modals.download.fileSelection.files', {}) }}</span>
              <ChevronDown :size="12" :stroke-width="2" aria-hidden="true" :class="filesExpanded ? 'rotate-180' : ''" />
            </button>
            <span v-if="sizeLabel" class="font-mono">{{ sizeLabel }}</span>
          </span>
        </div>
        <p
          v-if="hasEmptySelection"
          class="m-0 mt-1 lm-t-micro text-amber"
          data-testid="dl-version-files-empty-hint"
        >{{ t('webui.download.selectAtLeastOneFile', {}) }}</p>
        <p
          v-if="!downloadAllowed"
          class="m-0 mt-1 lm-t-micro text-amber"
          data-testid="dl-version-onsite-reason"
        >{{ t('webui.detail.versions.onsiteOnly', {}) }}</p>
      </div>
    </div>

    <div
      v-if="filesExpanded"
      class="border-t border-line px-3 pb-2.5 pt-2"
      data-testid="dl-version-files-panel"
      :data-version-id="String(version.id)"
    >
      <div v-if="activeGroupLabel" class="mb-1.5 flex items-center justify-between gap-2" data-testid="dl-routing-lock-hint">
        <span class="inline-flex items-center rounded bg-surface-2 px-2 py-0.5 lm-t-micro text-ink-soft">{{ activeGroupLabel }}</span>
        <button
          type="button"
          class="lm-t-label font-medium text-accent hover:underline"
          data-testid="dl-select-all-group"
          :data-version-id="String(version.id)"
          @click="emit('selectAllInGroup')"
        >{{ t('webui.download.wizard.selectAllInGroup', {}) }}</button>
      </div>
      <div class="space-y-0.5">
        <label
          v-for="f in weights"
          :key="String(f.id)"
          class="flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors"
          :class="fileDisabled(f) ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-hover'"
          data-testid="dl-file-card"
          :data-file-id="String(f.id)"
          :data-file="f.name || String(f.id)"
          :data-version-id="String(version.id)"
          :data-selected="isFileChecked(f) ? 'true' : 'false'"
          :title="fileLockTitle(f)"
        >
          <input
            type="checkbox"
            class="size-4 flex-none accent-accent"
            :checked="isFileChecked(f)"
            :disabled="fileDisabled(f)"
            :aria-label="String(f.name || f.id)"
            data-testid="dl-file-checkbox"
            :data-file-checkbox-id="String(f.id)"
            @change="emit('toggleFile', f)"
          />
          <div class="min-w-0 flex-1">
            <div class="break-all lm-t-label font-medium text-ink">{{ f.name || String(f.id) }}</div>
            <div class="mt-0.5 flex flex-wrap items-center gap-1.5">
              <span v-if="isFileLocal(f)" class="lm-badge lm-badge-library" data-testid="dl-file-in-library">
                {{ t('modals.model.versions.badges.inLibrary', {}) }}
              </span>
              <span class="rounded bg-hover px-1.5 py-0.5 lm-t-micro text-ink-soft" data-testid="dl-file-group">
                {{ fileGroupLabel(f) }}
              </span>
              <span v-if="fileMetaStr(f, 'size')" class="rounded bg-surface-2 px-1.5 py-0.5 lm-t-micro text-ink-soft">{{ fileMetaStr(f, 'size') }}</span>
              <span v-if="fileFormatLabel(f)" class="rounded bg-surface-2 px-1.5 py-0.5 lm-t-micro text-ink-soft">{{ fileFormatLabel(f) }}</span>
              <span v-if="f.metadata?.fp" class="rounded bg-surface-2 px-1.5 py-0.5 lm-t-micro text-ink-soft">{{ f.metadata?.fp }}</span>
            </div>
          </div>
          <span v-if="f.sizeKB" class="flex-none font-mono lm-t-label text-muted">{{ formatFileSize(f.sizeKB * 1024) }}</span>
        </label>
      </div>
    </div>
  </div>
</template>
