<script setup lang="ts">
/**
 * Studio Console model-card loading placeholder.
 *
 * Mirrors ModelCard's exact outer footprint so swapping skeletons for cards
 * never shifts the grid:
 *   cover 4:5 + 6px gap + 14px meta row
 * The 12px title bar sits inside the cover at the same inset as the overlaid
 * title (the real title is not a separate row, so neither is its skeleton).
 */
</script>

<template>
  <div
    class="lm-card-skeleton flex min-w-0 flex-col gap-[6px]"
    aria-hidden="true"
    data-testid="model-card-skeleton"
  >
    <div
      class="lm-skeleton relative aspect-[4/5] w-full overflow-hidden rounded-xl border border-[var(--lm-media-border)]"
      data-testid="skeleton-cover"
    >
      <div class="lm-scrim pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />
      <div
        class="lm-skeleton absolute bottom-[10px] left-[10px] right-[10px] h-[12px] rounded-[4px]"
        data-testid="skeleton-title"
      />
    </div>

    <div class="flex h-[14px] min-w-0 items-center px-px" data-testid="skeleton-meta-row">
      <div class="lm-skeleton h-[8px] w-[58%] rounded-full" data-testid="skeleton-meta" />
    </div>
  </div>
</template>

<style scoped>
.lm-card-skeleton {
  pointer-events: none;
  user-select: none;
}
</style>
