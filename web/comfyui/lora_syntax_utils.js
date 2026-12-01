import { LORA_PATTERN } from "./utils.js";
import { formatLbwSyntax } from "./lora_block_weight.js";

const DEFAULT_DECIMALS = 2;
const DEFAULT_DEBOUNCE_MS = 80;

function normalizeStrengthValue(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return (1).toFixed(DEFAULT_DECIMALS);
  }
  return numeric.toFixed(DEFAULT_DECIMALS);
}

function shouldIncludeClipStrength(lora, hadClipFromText) {
  const clip = lora?.clipStrength;
  const strength = lora?.strength;

  if (clip === undefined || clip === null) {
    return Boolean(hadClipFromText);
  }

  const clipValue = Number(clip);
  const strengthValue = Number(strength);

  if (!Number.isFinite(clipValue) || !Number.isFinite(strengthValue)) {
    return Boolean(hadClipFromText);
  }

  if (Math.abs(clipValue - strengthValue) > Number.EPSILON) {
    return true;
  }

  // A collapsed row has one effective strength. Do not keep a duplicate
  // second value just because the original tag had one: that leaves the text,
  // the row and the info card showing different numbers.
  return Boolean(lora?.expanded);
}

function cleanupLoraSyntax(text) {
  if (!text) {
    return "";
  }

  // Protect <lora:...> tags with placeholders before cleanup: names inside
  // the tags may legitimately contain repeated spaces or commas (e.g.
  // "test -  0021"), and collapsing them breaks file resolution at runtime.
  const protectedTags = [];
  LORA_PATTERN.lastIndex = 0;
  const masked = text.replace(LORA_PATTERN, (match) => {
    protectedTags.push(match);
    return `\u0000${protectedTags.length - 1}\u0000`;
  });

  let cleaned = masked
    .replace(/\s+/g, " ")
    .replace(/,\s*,+/g, ",")
    .replace(/\s*,\s*/g, ",")
    .trim();

  if (cleaned === ",") {
    return "";
  }

  cleaned = cleaned.replace(/(^,)|(,$)/g, "");
  cleaned = cleaned.replace(/,\s*/g, ", ");

  return cleaned
    .trim()
    .replace(/\u0000(\d+)\u0000/g, (_, index) => protectedTags[Number(index)]);
}

export function applyLoraValuesToText(originalText, loras) {
  const baseText = typeof originalText === "string" ? originalText : "";
  const loraArray = Array.isArray(loras) ? loras : [];
  const loraMap = new Map();

  loraArray.forEach((lora) => {
    if (!lora || !lora.name) {
      return;
    }
    loraMap.set(lora.name, lora);
  });

  LORA_PATTERN.lastIndex = 0;
  const retainedNames = new Set();

  const updated = baseText.replace(
    LORA_PATTERN,
    (match, name, strength, clipStrength) => {
      const lora = loraMap.get(name);
      if (!lora) {
        return "";
      }

      retainedNames.add(name);

      const formattedStrength = normalizeStrengthValue(
        lora.strength ?? strength
      );
      const formattedClip = normalizeStrengthValue(
        lora.clipStrength ?? lora.strength ?? clipStrength
      );

      const includeClip = shouldIncludeClipStrength(lora, clipStrength);

      const clipPart = includeClip ? `:${formattedClip}` : "";
      const lbwSyntax = formatLbwSyntax(lora.lbw);
      const lbwPart = lbwSyntax ? `:${lbwSyntax}` : "";
      return `<lora:${name}:${formattedStrength}${clipPart}${lbwPart}>`;
    }
  );

  const cleaned = cleanupLoraSyntax(updated);

  if (loraMap.size === retainedNames.size) {
    return cleaned;
  }

  // Some LoRAs in the widget are not represented in the input text.
  // Append them in a deterministic order so that the syntax stays complete.
  const missingEntries = [];
  loraMap.forEach((lora, name) => {
    if (retainedNames.has(name)) {
      return;
    }

    const formattedStrength = normalizeStrengthValue(lora.strength);
    const formattedClip = normalizeStrengthValue(
      lora.clipStrength ?? lora.strength
    );
    const includeClip = shouldIncludeClipStrength(lora, null);

    const clipPart = includeClip ? `:${formattedClip}` : "";
    const lbwSyntax = formatLbwSyntax(lora.lbw);
    const lbwPart = lbwSyntax ? `:${lbwSyntax}` : "";
    missingEntries.push(`<lora:${name}:${formattedStrength}${clipPart}${lbwPart}>`);
  });

  if (missingEntries.length === 0) {
    return cleaned;
  }

  const separator = cleaned ? " " : "";
  return `${cleaned}${separator}${missingEntries.join(" ")}`.trim();
}

export function debounce(fn, delay = DEFAULT_DEBOUNCE_MS) {
  let timeoutId = null;
  let lastArgs = [];
  let lastContext = null;

  const debounced = function (...args) {
    lastArgs = args;
    lastContext = this;

    if (timeoutId) {
      clearTimeout(timeoutId);
    }

    timeoutId = setTimeout(() => {
      timeoutId = null;
      fn.apply(lastContext, lastArgs);
    }, delay);
  };

  debounced.flush = () => {
    if (!timeoutId) {
      return;
    }

    clearTimeout(timeoutId);
    timeoutId = null;
    fn.apply(lastContext, lastArgs);
  };

  debounced.cancel = () => {
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  };

  return debounced;
}

export function __testables() {
  return {
    normalizeStrengthValue,
    shouldIncludeClipStrength,
    cleanupLoraSyntax,
  };
}
