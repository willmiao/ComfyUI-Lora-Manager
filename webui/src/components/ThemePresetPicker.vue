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
    class="grid"
    :class="compact ? 'grid-cols-3 gap-1.5' : 'grid-cols-6 gap-2 max-[860px]:grid-cols-3'"
  >
    <button
      v-for="preset in THEME_PRESETS"
      :key="preset.id"
      type="button"
      :data-testid="`theme-preset-${preset.id}`"
      :aria-pressed="ui.themePreset === preset.id ? 'true' : 'false'"
      class="outline-none focus-visible:ring-2 focus-visible:ring-accent"
      :class="[
        compact
          ? 'flex flex-col items-stretch gap-1 rounded-lg border p-1.5'
          : 'flex h-10 flex-row items-center gap-2 rounded-[10px] border px-2.5 transition-colors',
        ui.themePreset === preset.id
          ? compact
            ? 'border-accent bg-accent-soft'
            : 'border-accent-border bg-accent-soft'
          : compact
            ? 'border-line bg-surface-2 hover:border-line-strong hover:bg-hover'
            : 'border-line bg-[var(--lm-input)] hover:border-line-strong hover:bg-hover',
      ]"
      @click.stop="selectPreset(preset.id)"
    >
      <!-- Compact header swatch (used in AppHeader theme menu) -->
      <template v-if="compact">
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
          class="truncate text-center lm-t-xs font-medium"
          :class="ui.themePreset === preset.id ? 'text-accent' : 'text-ink'"
        >{{ t(preset.labelKey, {}) }}</span>
      </template>

      <!-- Compact swatch-orb pill (used in Settings Interface Option A) -->
      <template v-else>
        <span
          class="relative size-[22px] shrink-0 rounded-full border-2 shadow-[0_0_0_1px_rgba(255,255,255,0.07)]"
          :style="{ background: paletteFor(preset).ground, borderColor: paletteFor(preset).surface }"
          aria-hidden="true"
        >
          <span
            class="absolute -bottom-[2px] -right-[2px] size-[10px] rounded-full ring-[1.5px] ring-[var(--lm-input)]"
            :style="{ background: paletteFor(preset).accent }"
          />
        </span>
        <span
          class="min-w-0 flex-1 truncate text-left text-[12.5px]"
          :class="ui.themePreset === preset.id ? 'font-semibold text-accent' : 'font-medium text-ink'"
        >{{ t(preset.labelKey, {}) }}</span>
        <Check v-if="ui.themePreset === preset.id" :size="12" :stroke-width="2.6" class="shrink-0 text-accent" aria-hidden="true" />
      </template>
    </button>
  </div>
</template>
