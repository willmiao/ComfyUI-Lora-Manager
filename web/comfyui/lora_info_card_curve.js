import { t } from "./i18n.js";
import { createCurveEditor } from "./lora_curve_editor.js";
import { normalizeCurveConfig, rowFollowsCurve, setRowCurveConfig, updateLoraCurve } from "./lora_curve_row.js";
import { createInfoCardSwitch } from "./lora_info_card_controls.js";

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
      container.appendChild(el(
        "div",
        "lm-info-card__warning",
        t("infoCard.curve.notOnNode", "This LoRA is no longer on the node."),
      ));
      return;
    }

    const config = normalizeCurveConfig(entry.curve);
    const enabled = rowFollowsCurve(entry.curve);
    const section = el("section", "lm-info-card__section lm-info-card__curve");
    const header = el("div", "lm-info-card__section-header");
    header.appendChild(el("h3", "lm-info-card__heading", t("infoCard.curve.title", "Strength curve")));
    const enable = createInfoCardSwitch({
      checked: enabled,
      label: t("infoCard.curve.enable", "Enable strength curve"),
      onChange: (next) => {
        if (!updateLoraCurve(this.card.widget, this.card.loraName, next)) {
          this.card.setStatus(t("infoCard.rowMissing", "The LoRA row no longer exists"));
          return;
        }
        this.card.renderActiveTab();
      },
    });
    header.appendChild(enable.root);
    section.appendChild(header);

    const clipStrength = Number(entry.clipStrength ?? entry.strength ?? 1).toFixed(2);
    section.appendChild(el(
      "p",
      "lm-info-card__help",
      t(
        "infoCard.curve.help",
        "Model strength changes during sampling. CLIP strength remains fixed at {strength}.",
        { strength: clipStrength },
      ),
    ));

    this.editor = createCurveEditor({
      ...config,
      baselineStrength: Number(entry.strength),
      disabled: !enabled,
      bindValueDrag: this.card.bindValueDrag.bind(this.card),
      onChange: (next, { commit }) => {
        if (!setRowCurveConfig(this.card.widget, this.card.loraName, next, { commit })) {
          this.card.setStatus(t("infoCard.rowMissing", "The LoRA row no longer exists"));
        }
      },
    });
    section.appendChild(this.editor.root);
    section.appendChild(el(
      "p",
      "lm-info-card__curve-storage",
      t(
        "infoCard.curve.storage",
        "Saved in this workflow. Standard recipes and LoRA text do not include the curve.",
      ),
    ));
    container.appendChild(section);
  }
}
