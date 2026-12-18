import { t } from "./i18n.js";
import { createStageEditor } from "./lora_stage_editor.js";
import { normalizeStagesConfig, rowFollowsStages, setRowStagesConfig, updateLoraStages } from "./lora_stages_row.js";
import { createInfoCardSwitch } from "./lora_info_card_controls.js";

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export class LoraInfoCardStages {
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
        t("stage.notOnNode", "This LoRA is no longer on the node."),
      ));
      return;
    }

    const config = normalizeStagesConfig(entry.stages, entry.strength);
    const enabled = rowFollowsStages(entry.stages);
    const section = el("section", "lm-info-card__section lm-info-card__stages");
    const header = el("div", "lm-info-card__section-header");
    header.appendChild(el("h3", "lm-info-card__heading", t("infoCard.stages.title", "Stage schedule")));
    const enable = createInfoCardSwitch({
      checked: enabled,
      label: t("infoCard.stages.enable", "Enable stage schedule"),
      onChange: (next) => {
        if (!updateLoraStages(this.card.widget, this.card.loraName, next)) {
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
      t("infoCard.stages.help", "Model strength switches at each stage boundary. The last stage runs to the end. CLIP strength remains fixed at {strength}.", { strength: clipStrength }),
    ));
    section.appendChild(el(
      "p",
      "lm-info-card__help lm-stage-editor__warning",
      t("infoCard.stages.warning", "Native keyframes rebuild patched weights at each boundary; a few stages are usually enough. Use the Loader for a smooth curve."),
    ));

    this.editor = createStageEditor({
      ...config,
      baselineStrength: Number(entry.strength),
      disabled: !enabled,
      bindValueDrag: this.card.bindValueDrag.bind(this.card),
      onChange: (next, { commit }) => {
        if (!setRowStagesConfig(this.card.widget, this.card.loraName, { points: next.points }, { commit })) {
          this.card.setStatus(t("infoCard.rowMissing", "The LoRA row no longer exists"));
        }
      },
    });
    section.appendChild(this.editor.root);
    section.appendChild(el(
      "p",
      "lm-info-card__curve-storage",
      t("infoCard.stages.storage", "Saved in this workflow. Standard recipes and LoRA text do not include the stage schedule."),
    ));
    container.appendChild(section);
  }
}
