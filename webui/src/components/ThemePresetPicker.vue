<script setup lang="ts">
import { Check } from '@lucide/vue'
import { t } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { THEME_PRESETS, type ThemePresetId, type ThemePresetMeta } from '@/runtime/themePresets'

withDefaults(
  defineProps<{
    compact?: boolean
  }>(),
  { compact: false },
)

const ui = useUiStore()

function paletteFor(preset: ThemePresetMeta) {
  return ui.resolvedTheme === 'dark' ? preset.dark : preset.light
}

function selectPreset(id: ThemePresetId): void {
  ui.setThemePreset(id)
}
</script>

<template>
  <div
    role="group"
    :aria-label="t('header.theme.presets', {})"
    data-testid="theme-preset-picker"
    class="grid grid-cols-3"
    :class="compact ? 'gap-1.5' : 'gap-2'"
  >
    <button
      v-for="preset in THEME_PRESETS"
      :key="preset.id"
      type="button"
      :data-testid="`theme-preset-${preset.id}`"
      :aria-pressed="ui.themePreset === preset.id ? 'true' : 'false'"
      class="flex flex-col items-stretch rounded-lg border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
      :class="[
        compact ? 'gap-1 p-1.5' : 'gap-1.5 p-2',
        ui.themePreset === preset.id
          ? 'border-accent bg-accent-soft'
          : 'border-line bg-surface-2 hover:border-line-strong hover:bg-hover',
      ]"
      @click.stop="selectPreset(preset.id)"
    >
      <span
        class="flex h-7 w-full items-center overflow-hidden rounded-[5px] border border-black/15 px-1.5"
        :style="{ background: paletteFor(preset).ground }"
        aria-hidden="true"
      >
        <span
          class="block h-3.5 w-7 shrink-0 rounded-[3px]"
          :style="{ background: paletteFor(preset).surface, border: `1px solid ${paletteFor(preset).accent}33` }"
        />
        <span
          class="ml-1.5 block size-2.5 shrink-0 rounded-full"
          :style="{ background: paletteFor(preset).accent }"
        />
        <Check
          v-if="ui.themePreset === preset.id"
          :size="12"
          :stroke-width="2.6"
          class="ml-auto shrink-0"
          :style="{ color: paletteFor(preset).accent }"
        />
      </span>
      <span
        class="truncate text-center font-medium"
        :class="[compact ? 'lm-t-xs' : 'lm-t-sm', ui.themePreset === preset.id ? 'text-accent' : 'text-ink']"
      >{{ t(preset.labelKey, {}) }}</span>
    </button>
  </div>
</template>
