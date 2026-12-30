<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, ChevronUp } from '@lucide/vue'
import { t } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { readStorage, writeStorage } from '@/runtime/theme'
import { THEME_PRESETS, type ThemePresetId, type ThemePresetMeta } from '@/runtime/themePresets'
import CustomAccentControl from './CustomAccentControl.vue'

const props = withDefaults(
  defineProps<{
    compact?: boolean
  }>(),
  { compact: false },
)

const ui = useUiStore()

// Collapsed favorites view (Settings): first five presets, plus the active preset
// if it lives outside that set so the selected chip is never hidden.
const COLLAPSED_STORAGE_KEY = 'theme_chips_collapsed'
const COMMON_PRESET_IDS: readonly ThemePresetId[] = ['default', 'nord', 'midnight', 'monokai', 'dracula']

// Collapsed by default in Settings; only an explicit expand ('0') opens the full list.
const collapsed = ref(!props.compact && readStorage(COLLAPSED_STORAGE_KEY) !== '0')

const visiblePresets = computed<readonly ThemePresetMeta[]>(() => {
  if (props.compact || !collapsed.value) return THEME_PRESETS
  const common = THEME_PRESETS.filter((p) => COMMON_PRESET_IDS.includes(p.id))
  if (common.some((p) => p.id === ui.themePreset)) return common
  const current = THEME_PRESETS.find((p) => p.id === ui.themePreset)
  return current ? [...common, current] : common
})

const hiddenCount = computed(() => THEME_PRESETS.length - visiblePresets.value.length)

function paletteFor(preset: ThemePresetMeta) {
  return ui.resolvedTheme === 'dark' ? preset.dark : preset.light
}

function paletteSwatchStyle(preset: ThemePresetMeta) {
  const palette = paletteFor(preset)
  return {
    background: `linear-gradient(90deg, ${palette.ground} 0 33.33%, ${palette.surface} 33.33% 66.66%, ${palette.accent} 66.66% 100%)`,
    boxShadow: 'inset 0 0 0 1px rgba(0, 0, 0, 0.16)',
  }
}

function setCollapsed(value: boolean): void {
  collapsed.value = value
  writeStorage(COLLAPSED_STORAGE_KEY, value ? '1' : '0')
}

function selectPreset(id: ThemePresetId): void {
  ui.setThemePreset(id)
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <div v-if="!compact" class="flex items-center justify-between gap-2">
      <span class="lm-t-label font-medium text-muted">{{ t('header.theme.presets', {}) }}</span>
      <button
        type="button"
        data-testid="theme-preset-collapse-toggle"
        :aria-expanded="collapsed ? 'false' : 'true'"
        :aria-label="collapsed ? t('header.theme.showAllPresets', { count: THEME_PRESETS.length }) : t('header.theme.showLessPresets', {})"
        class="inline-flex h-6 items-center gap-1 rounded-[6px] px-1.5 lm-t-label font-medium text-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent"
        @click.stop="setCollapsed(!collapsed)"
      >
        <span>{{ collapsed ? t('header.theme.showAllPresets', { count: THEME_PRESETS.length }) : t('header.theme.showLessPresets', {}) }}</span>
        <ChevronUp v-if="!collapsed" :size="12" :stroke-width="2" aria-hidden="true" />
        <ChevronDown v-else :size="12" :stroke-width="2" aria-hidden="true" />
      </button>
    </div>

    <div
      role="group"
      :aria-label="t('header.theme.presets', {})"
      data-testid="theme-preset-picker"
      class="flex flex-wrap items-center gap-1.5"
    >
      <button
        v-for="preset in visiblePresets"
        :key="preset.id"
        type="button"
        :data-testid="`theme-preset-${preset.id}`"
        :aria-pressed="ui.themePreset === preset.id ? 'true' : 'false'"
        :title="t(preset.labelKey, {})"
        class="inline-flex h-7 max-w-full items-center gap-1.5 rounded-[7px] border px-2.5 lm-t-label font-medium leading-none outline-none transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-accent"
        :class="ui.themePreset === preset.id
          ? 'border-accent-border bg-accent-soft text-accent'
          : 'border-line bg-surface-2 text-ink hover:border-line-strong hover:bg-hover'"
        @click.stop="selectPreset(preset.id)"
      >
        <span
          class="h-3.5 w-6 shrink-0 rounded-[4px]"
          :style="paletteSwatchStyle(preset)"
          aria-hidden="true"
        />
        <span class="truncate">{{ t(preset.labelKey, {}) }}</span>
      </button>

      <button
        v-if="collapsed && hiddenCount > 0"
        type="button"
        data-testid="theme-preset-more-chip"
        :aria-label="t('header.theme.showAllPresets', { count: THEME_PRESETS.length })"
        :title="t('header.theme.showAllPresets', { count: THEME_PRESETS.length })"
        class="inline-flex h-7 shrink-0 items-center rounded-[7px] border border-dashed border-line-strong bg-transparent px-2.5 font-mono lm-t-label font-medium text-muted outline-none transition-colors hover:border-accent-border hover:text-accent focus-visible:ring-2 focus-visible:ring-accent"
        @click.stop="setCollapsed(false)"
      >+{{ hiddenCount }}</button>
    </div>

    <CustomAccentControl v-if="!compact" />
  </div>
</template>
