import { createCurveEditor } from "./lora_curve_editor.js";
import { normalizeCurveConfig, rowFollowsCurve, setRowCurveConfig, updateLoraCurve } from "./lora_curve_row.js";

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export class LoraInfoCardCurve {
  constructor(card) {
    this.card = card;
    this.editor = null;
  }

  destroy() {
    this.editor?.destroy();
    this.editor = null;
  }

  render(container) {
    this.destroy();
    const entry = this.card.currentEntry();
    if (!entry) {
      container.appendChild(el("div", "lm-info-card__warning", "This LoRA is no longer on the node."));
      return;
    }

    const config = normalizeCurveConfig(entry.curve);
    const enabled = rowFollowsCurve(entry.curve);
    const section = el("section", "lm-info-card__section lm-info-card__curve");
    const header = el("div", "lm-info-card__curve-header");
    header.appendChild(el("h3", "lm-info-card__heading", "Strength curve"));
    const enable = el("div", "lm-info-card__curve-enable");
    const toggle = el("button", "lm-info-card__curve-switch");
    toggle.type = "button";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-checked", String(enabled));
    toggle.setAttribute("aria-label", "Enable strength curve");
    const track = el("span", "lm-info-card__curve-switch-track");
    track.setAttribute("aria-hidden", "true");
    track.appendChild(el("span", "lm-info-card__curve-switch-thumb"));
    toggle.appendChild(track);
    enable.append(toggle, el("span", "", enabled ? "On" : "Off"));
    header.appendChild(enable);
    section.appendChild(header);

    const clipStrength = Number(entry.clipStrength ?? entry.strength ?? 1).toFixed(2);
    section.appendChild(el(
      "p",
      "lm-info-card__curve-help",
      `Model strength changes during sampling. CLIP strength remains fixed at ${clipStrength}.`,
    ));

    this.editor = createCurveEditor({
      ...config,
      baselineStrength: Number(entry.strength),
      disabled: !enabled,
      onChange: (next, { commit }) => {
        if (!setRowCurveConfig(this.card.widget, this.card.loraName, next, { commit })) {
          this.card.setStatus("The LoRA row no longer exists");
          return;
        }
        if (commit) this.card.setStatus("Strength curve updated");
      },
    });
    section.appendChild(this.editor.root);
    section.appendChild(el(
      "p",
      "lm-info-card__curve-storage",
      "Saved in this workflow. Standard recipes and LoRA text do not include the curve.",
    ));
    container.appendChild(section);

    toggle.addEventListener("click", () => {
      const next = !enabled;
      if (!updateLoraCurve(this.card.widget, this.card.loraName, next)) {
        this.card.setStatus("The LoRA row no longer exists");
        return;
      }
      this.card.renderActiveTab();
    });
  }
}
