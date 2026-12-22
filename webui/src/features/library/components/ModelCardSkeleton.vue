<script setup lang="ts">
/**
 * Studio Console model-card loading placeholder.
 *
 * Mirrors ModelCard's exact outer footprint so swapping skeletons for cards
 * never shifts the grid:
 *   cover 4:5 + 6px gap + responsive meta row (same token as ModelCard)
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
        class="lm-skeleton lm-card-skeleton-title absolute bottom-[10px] left-[10px] right-[10px] rounded-[4px]"
        data-testid="skeleton-title"
      />
    </div>

    <div class="lm-card-meta flex min-w-0 items-center px-px" data-testid="skeleton-meta-row">
      <div class="lm-skeleton lm-card-skeleton-meta w-[58%] rounded-full" data-testid="skeleton-meta" />
    </div>
  </div>
</template>

<style scoped>
.lm-card-skeleton {
  pointer-events: none;
  user-select: none;
}

.lm-card-skeleton-title {
  height: 12px;
}

.lm-card-skeleton-meta {
  height: var(--lm-card-meta-line);
}

@media (min-width: 1600px) {
  .lm-card-skeleton-title {
    height: 14px;
  }
}
</style>
