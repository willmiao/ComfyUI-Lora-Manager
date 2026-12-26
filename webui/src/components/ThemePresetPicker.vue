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
    :class="compact ? 'grid-cols-3 gap-1.5' : 'grid-cols-3 gap-2 max-[520px]:grid-cols-2'"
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
          ? 'flex flex-col items-stretch gap-1 rounded-lg border p-1.5 transition-colors'
          : 'flex flex-col gap-2 rounded-xl border p-2 text-left transition-all duration-150',
        ui.themePreset === preset.id
          ? compact
            ? 'border-accent bg-accent-soft'
            : 'border-accent-border bg-accent-softer shadow-[0_0_0_1px_var(--lm-accent-border)]'
          : compact
            ? 'border-line bg-surface-2 hover:border-line-strong hover:bg-hover'
            : 'border-line bg-surface hover:border-line-strong hover:bg-hover',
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

      <!-- Studio specimen card (Settings Interface): mini rail + canvas + cards -->
      <template v-else>
        <span
          class="flex h-11 w-full overflow-hidden rounded-lg border"
          :style="{
            background: paletteFor(preset).ground,
            borderColor: `color-mix(in srgb, ${paletteFor(preset).ink} 14%, transparent)`,
          }"
          aria-hidden="true"
        >
          <span
            class="flex w-7 shrink-0 flex-col gap-1 border-r px-1.5 pt-2"
            :style="{
              background: paletteFor(preset).surface,
              borderColor: `color-mix(in srgb, ${paletteFor(preset).ink} 10%, transparent)`,
            }"
          >
            <span class="h-1.5 w-full rounded-full" :style="{ background: paletteFor(preset).accent }" />
            <span class="h-1 w-3/4 rounded-full" :style="{ background: paletteFor(preset).ink, opacity: 0.28 }" />
            <span class="h-1 w-4/5 rounded-full" :style="{ background: paletteFor(preset).ink, opacity: 0.2 }" />
          </span>
          <span class="grid flex-1 grid-cols-2 gap-1.5 p-1.5">
            <span
              class="relative flex flex-col justify-end rounded-[4px] border p-1"
              :style="{
                background: paletteFor(preset).surface,
                borderColor: `color-mix(in srgb, ${paletteFor(preset).ink} 12%, transparent)`,
              }"
            >
              <span
                class="absolute left-1 top-1 size-2 rounded-full"
                :style="{ background: paletteFor(preset).accent }"
              />
              <span class="h-1 w-4/5 rounded-full" :style="{ background: paletteFor(preset).ink, opacity: 0.72 }" />
            </span>
            <span
              class="flex flex-col justify-end rounded-[4px] border p-1"
              :style="{
                background: paletteFor(preset).surface,
                borderColor: `color-mix(in srgb, ${paletteFor(preset).ink} 12%, transparent)`,
              }"
            >
              <span class="h-1 w-3/5 rounded-full" :style="{ background: paletteFor(preset).ink, opacity: 0.42 }" />
            </span>
          </span>
        </span>
        <span class="flex w-full items-center justify-between gap-2 px-0.5">
          <span
            class="truncate text-[12.5px] leading-5"
            :class="ui.themePreset === preset.id ? 'font-semibold text-ink-strong' : 'font-medium text-ink'"
          >{{ t(preset.labelKey, {}) }}</span>
          <span
            v-if="ui.themePreset === preset.id"
            class="grid size-4 shrink-0 place-items-center rounded-full bg-accent text-accent-ink"
            aria-hidden="true"
          >
            <Check :size="10" :stroke-width="3" />
          </span>
        </span>
      </template>
    </button>
  </div>
</template>
