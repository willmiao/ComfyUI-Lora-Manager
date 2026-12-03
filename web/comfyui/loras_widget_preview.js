import { fetchModelPreviewData } from "./preview_tooltip.js";
import { hasRealPreview, isVideoPreviewUrl } from "./mediaTypes.js";
import { normalizeLoraNameKey } from "./loras_widget_utils.js";

const previewUrlCache = new Map();
const MAX_CONCURRENT_PREVIEWS = 4;

export function clearLoraPreviewCache() {
  previewUrlCache.clear();
}

function getPreviewUrl(loraName) {
  const key = normalizeLoraNameKey(loraName) || loraName;
  if (!previewUrlCache.has(key)) {
    const request = fetchModelPreviewData("loras", loraName)
      .then((data) => hasRealPreview(data?.previewUrl) ? data.previewUrl : "")
      .catch(() => "");
    previewUrlCache.set(key, request);
  }
  return previewUrlCache.get(key);
}

function renderPlaceholder(element) {
  const placeholder = document.createElement("span");
  placeholder.className = "lm-lora-thumbnail-placeholder";
  placeholder.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>';
  element.replaceChildren(placeholder);
}

export class LoraThumbnailLoader {
  constructor(container) {
    this.container = container;
    this.generation = 0;
    this.observer = null;
    this.pending = [];
    this.active = 0;
  }

  reset() {
    this.generation += 1;
    this.pending = [];
    this.observer?.disconnect();
    this.observer = null;
  }

  attach(element, loraName, { missing = false } = {}) {
    element.className = "lm-lora-thumbnail";
    element.setAttribute("aria-hidden", "true");
    renderPlaceholder(element);

    if (missing) return;

    const generation = this.generation;
    element.dataset.loraPreviewName = loraName;

    if (typeof IntersectionObserver !== "function") {
      this.enqueue(element, loraName, generation);
      return;
    }

    if (!this.observer) {
      this.observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          this.observer?.unobserve(entry.target);
          this.enqueue(entry.target, entry.target.dataset.loraPreviewName, generation);
        }
      }, {
        root: this.container,
        rootMargin: "96px",
      });
    }

    this.observer.observe(element);
  }

  enqueue(element, loraName, generation) {
    if (generation !== this.generation || element.dataset.previewQueued === "true") {
      return;
    }
    element.dataset.previewQueued = "true";
    this.pending.push({ element, loraName, generation });
    this.drain();
  }

  drain() {
    while (this.active < MAX_CONCURRENT_PREVIEWS && this.pending.length > 0) {
      const item = this.pending.shift();
      this.active += 1;
      void this.load(item).finally(() => {
        this.active -= 1;
        this.drain();
      });
    }
  }

  async load({ element, loraName, generation }) {
    const previewUrl = await getPreviewUrl(loraName);
    if (generation !== this.generation) return;

    if (!previewUrl) {
      renderPlaceholder(element);
      return;
    }

    const isVideo = isVideoPreviewUrl(previewUrl);
    const media = document.createElement(isVideo ? "video" : "img");
    media.className = "lm-lora-thumbnail-media";
    media.draggable = false;
    media.addEventListener("error", () => {
      if (generation === this.generation) {
        renderPlaceholder(element);
      }
    }, { once: true });

    if (isVideo) {
      media.muted = true;
      media.playsInline = true;
      media.preload = "metadata";
    } else {
      media.alt = "";
      media.loading = "lazy";
      media.decoding = "async";
    }
    element.replaceChildren(media);
    media.src = previewUrl;
  }

  cleanup() {
    this.reset();
  }
}
