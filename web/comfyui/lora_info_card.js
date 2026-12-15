import { app } from "../../scripts/app.js";
import { sanitizeDescriptionHtml } from "./description_html.js";
import { createFloatingPanel } from "./floating_panel.js";
import { ensureLmStyles } from "./lm_styles_loader.js";
import { findLoraIndex } from "./lora_selection.js";
import { copyToClipboard, normalizeLoraNameKey, showToast, syncClipStrengthIfCollapsed } from "./loras_widget_utils.js";
import { isVideoPreviewUrl } from "./mediaTypes.js";
import {
  fetchLoraDetails,
  formatUsageTips,
  openLoraManager,
  refreshLoraMetadata,
  saveLoraFavorite,
  saveLoraNotes,
} from "./lora_canvas_api.js";
import {
  buildLicenseIconData,
  buildNewLicenseIconData,
  createLicenseIconElement,
  createNewLicenseIconElement,
  hasLicenseMetadata,
  parseLicenseFlags,
} from "./license_icons.js";
import { openLoraQuickPanel } from "./lora_quick_panel.js";
import { LoraInfoCardBlocks } from "./lora_info_card_blocks.js";
import { LoraInfoCardCurve } from "./lora_info_card_curve.js";
import { LoraInfoCardStages } from "./lora_info_card_stages.js";
import { applyNodeInfoCardTheme, nodeInfoCardThemeKey } from "./lora_info_card_theme.js";
import { rowFollowsCurve } from "./lora_curve_row.js";
import { rowFollowsStages } from "./lora_stages_row.js";
import { t, onLocaleChange } from "./i18n.js";
import { isAppMode } from "./ui_mode.js";

const PANEL_GAP = 10;
const MIN_CANVAS_UI_SCALE = 0.85;
const MAX_CANVAS_UI_SCALE = 1.35;
const ACTIVE_TAB_KEY = "lm:info-card:active-tab";
const VALID_TABS = new Set(["overview", "curve", "stages", "blocks", "notes", "description"]);
let activeInfoCard = null;

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export { sanitizeDescriptionHtml } from "./description_html.js";

export function getInfoCardCanvasScale(canvas) {
  // App mode re-hosts the widget in a fixed panel: canvas zoom no longer
  // applies to it, so render the card at its normal size.
  if (isAppMode()) return 1;
  const rawScale = Number(canvas?.ds?.scale);
  if (!Number.isFinite(rawScale) || rawScale <= 0) return 1;
  return Math.min(MAX_CANVAS_UI_SCALE, Math.max(MIN_CANVAS_UI_SCALE, rawScale));
}

export function computeInfoCardPosition(anchor, panel, viewport, gap = PANEL_GAP, margin = 12) {
  const candidates = [
    { left: anchor.right + gap, top: anchor.top },
    { left: anchor.left - panel.width - gap, top: anchor.top },
    { left: anchor.left, top: anchor.bottom + gap },
    { left: anchor.left, top: anchor.top - panel.height - gap },
  ];
  const fitting = candidates.find((candidate) =>
    candidate.left >= margin &&
    candidate.top >= margin &&
    candidate.left + panel.width <= viewport.width - margin &&
    candidate.top + panel.height <= viewport.height - margin
  );
  if (fitting) return fitting;

  const right = candidates[0];
  return {
    left: Math.max(margin, Math.min(right.left, viewport.width - panel.width - margin)),
    top: Math.max(margin, Math.min(right.top, viewport.height - panel.height - margin)),
  };
}

export function updateLoraStrength(widget, loraName, field, rawValue, { commit = true } = {}) {
  const value = Number(rawValue);
  if (!Number.isFinite(value)) return false;
  const loras = Array.isArray(widget?.value) ? widget.value.slice() : [];
  const index = findLoraIndex(loras, normalizeLoraNameKey(loraName));
  if (index < 0) return false;
  const entry = { ...loras[index], [field]: value.toFixed(2) };
  if (field === "strength") syncClipStrengthIfCollapsed(entry);
  loras[index] = entry;
  widget.value = loras;
  if (commit) widget.callback?.(loras);
  return true;
}

export class LoraInfoCard {
  constructor({ node, widget, loraName, anchorElement, initialTab }) {
    this.node = node;
    this.widget = widget;
    this.loraName = loraName;
    // The row button that opened the card. App mode has no visible node to
    // anchor to, so the card follows the button instead.
    this.anchorElement = anchorElement || null;
    this.details = null;
    this.useNewLicenseIcons = true;
    this.activeTab = VALID_TABS.has(initialTab) ? initialTab : "overview";
    if (!initialTab) {
      try {
        const savedTab = localStorage.getItem(ACTIVE_TAB_KEY);
        if (VALID_TABS.has(savedTab)) this.activeTab = savedTab;
      } catch { /* default */ }
    }
    this.followFrame = null;
    this.userMoved = false;
    this.nodeThemeKey = null;
    this.panel = null;
    this.notesDraft = null;
    this.originalNotes = "";
    this.savingNotes = false;
    this.savingFavorite = false;
    this.blocksEditor = new LoraInfoCardBlocks(this);
    this.curveEditor = new LoraInfoCardCurve(this);
    this.stagesEditor = new LoraInfoCardStages(this);
  }

  /**
   * The node whose class decides the available tabs. A promoted copy sits on a
   * subgraph node; its editor points back at the node it was promoted from.
   */
  capabilityNode() {
    return this.widget?.__lmSourceNode ?? this.node;
  }

  supportsBlockWeights() {
    return this.capabilityNode()?.comfyClass === "Lora Loader (LoraManager)" && !!this.currentEntry();
  }

  supportsCurve() {
    return ["Lora Loader (LoraManager)", "Lora Stacker (LoraManager)"].includes(this.capabilityNode()?.comfyClass)
      && !!this.currentEntry();
  }

  supportsStages() {
    return this.capabilityNode()?.comfyClass === "Create Hook LoRA (LoraManager)"
      && !!this.currentEntry();
  }

  open() {
    ensureLmStyles();
    this.panel = createFloatingPanel({
      title: t("infoCard.title", "LoRA info"),
      context: this.loraName,
      className: "lm-info-card",
      width: 410,
      height: 640,
      minWidth: 340,
      minHeight: 380,
      onClose: () => {
        this.curveEditor.destroy();
        this.stagesEditor.destroy();
        cancelAnimationFrame(this.followFrame);
        if (activeInfoCard === this) activeInfoCard = null;
      },
      onDragStart: () => { this.userMoved = true; },
    });
    this.buildLoading();
    this.followAnchor();
    this.loadDetails();
    return this;
  }

  close() {
    this.panel?.close();
  }

  anchorRect() {
    if (isAppMode()) {
      // No visible node exists in App mode and the hidden canvas cannot map
      // graph coordinates to the screen, so follow the row button instead.
      const anchorElement = this.anchorElement;
      if (anchorElement?.isConnected) {
        const rect = anchorElement.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return rect;
      }
      return null;
    }
    if (this.node?.id != null) {
      const nodeElement = document.querySelector(`[data-node-id="${this.node.id}"]`);
      if (nodeElement?.isConnected) return nodeElement.getBoundingClientRect();
    }
    const canvas = app.canvas;
    const scale = canvas?.ds?.scale;
    const offset = canvas?.ds?.offset;
    const canvasElement = canvas?.canvas;
    if (!canvasElement || !this.node?.pos || !this.node?.size) return null;
    const canvasRect = canvasElement.getBoundingClientRect();
    const titleHeight = globalThis.LiteGraph?.NODE_TITLE_HEIGHT || 30;
    const zoom = scale || 1;
    const [offsetX = 0, offsetY = 0] = offset || [];
    const left = canvasRect.left + (this.node.pos[0] + offsetX) * zoom;
    const top = canvasRect.top + (this.node.pos[1] - titleHeight + offsetY) * zoom;
    return {
      left,
      top,
      right: left + this.node.size[0] * zoom,
      bottom: top + (this.node.size[1] + titleHeight) * zoom,
    };
  }

  followAnchor() {
    if (!this.panel?.isOpen()) return;
    this.syncNodeTheme();
    const scale = getInfoCardCanvasScale(app.canvas);
    this.panel.setScale(scale);
    if (!this.userMoved) {
      const anchor = this.anchorRect();
      if (!anchor) {
        // App mode rebuilds rows while the user edits; a transient missing
        // anchor must not close a card the user is reading. Canvas mode keeps
        // closing (e.g. the node itself went away).
        if (!isAppMode()) {
          this.close();
          return;
        }
      } else {
        const panelRect = this.panel.getVisualRect();
        const position = computeInfoCardPosition(anchor, panelRect, {
          width: window.innerWidth,
          height: window.innerHeight,
        }, PANEL_GAP * scale);
        this.panel.setPosition(position.left, position.top);
      }
    }
    this.followFrame = requestAnimationFrame(() => this.followAnchor());
  }

  /**
   * Tint the card with the node's own colours (right-click → Colors): the
   * header follows the node title colour and the body takes a wash of the node
   * background, so a coloured node no longer sits next to a theme-coloured
   * card. Re-applied only when the node colours change, which keeps the
   * per-frame follow cheap while still tracking a colour edit made with the
   * card open.
   */
  syncNodeTheme() {
    const element = this.panel?.element;
    if (!element) return;
    const key = nodeInfoCardThemeKey(this.node);
    if (key === this.nodeThemeKey) return;
    applyNodeInfoCardTheme(element, this.node);
    this.nodeThemeKey = key;
  }

  buildLoading() {
    this.panel.body.replaceChildren();
    this.panel.body.appendChild(el("div", "lm-info-card__loading", t("infoCard.loading", "Loading local details…")));
    this.panel.footer.replaceChildren();
  }

  async loadDetails() {
    try {
      const details = await fetchLoraDetails(this.loraName);
      if (!this.panel?.isOpen()) return;
      this.details = details;
      this.useNewLicenseIcons = details.use_new_license_icons !== false;
      if (!this.notesDirty()) {
        this.originalNotes = details.notes || "";
        this.notesDraft = this.originalNotes;
      }
      this.render();
    } catch (error) {
      if (!this.panel?.isOpen()) return;
      this.panel.body.replaceChildren();
      this.panel.body.appendChild(el("div", "lm-info-card__error", error.message));
      this.renderFooter();
    }
  }

  currentEntry() {
    const loras = Array.isArray(this.widget?.value) ? this.widget.value : [];
    const index = findLoraIndex(loras, normalizeLoraNameKey(this.loraName));
    return index >= 0 ? loras[index] : null;
  }

  render() {
    const { body } = this.panel;
    body.replaceChildren();
    this.panel.setContext(this.details.model_name || this.loraName);

    const tabs = el("nav", "lm-info-card__tabs");
    tabs.setAttribute("aria-label", t("infoCard.sectionsAriaLabel", "LoRA information sections"));
    this.tabButtons = {};
    const availableTabs = [
      ["overview", t("infoCard.tabOverview", "Overview")],
      ["notes", t("infoCard.tabNotes", "Notes")],
      ["description", t("infoCard.tabDescription", "Description")],
    ];
    if (this.supportsCurve()) availableTabs.push(["curve", t("infoCard.tabCurve", "Curve")]);
    if (this.supportsStages()) availableTabs.push(["stages", t("infoCard.tabStages", "Stages")]);
    if (this.supportsBlockWeights()) availableTabs.push(["blocks", t("infoCard.tabBlocks", "Blocks")]);
    if (!availableTabs.some(([id]) => id === this.activeTab)) this.activeTab = "overview";
    for (const [id, label] of availableTabs) {
      const button = el("button", "lm-info-card__tab", label);
      button.type = "button";
      button.classList.toggle("is-active", this.activeTab === id);
      button.setAttribute("aria-pressed", String(this.activeTab === id));
      button.addEventListener("click", () => this.setActiveTab(id));
      this.tabButtons[id] = button;
      tabs.appendChild(button);
    }
    body.appendChild(tabs);
    this.tabContent = el("div", "lm-info-card__tab-content");
    body.appendChild(this.tabContent);
    this.renderActiveTab();
    this.renderFooter();
  }

  setActiveTab(tab) {
    if (!VALID_TABS.has(tab)
        || (tab === "blocks" && !this.supportsBlockWeights())
        || (tab === "stages" && !this.supportsStages())
        || (tab === "curve" && !this.supportsCurve())) return;
    this.activeTab = tab;
    try { localStorage.setItem(ACTIVE_TAB_KEY, tab); } catch { /* cosmetic only */ }
    for (const [id, button] of Object.entries(this.tabButtons)) {
      button.classList.toggle("is-active", id === tab);
      button.setAttribute("aria-pressed", String(id === tab));
    }
    this.renderActiveTab();
  }

  renderActiveTab() {
    this.curveEditor.destroy();
    this.stagesEditor.destroy();
    this.tabContent.replaceChildren();
    const isNotes = this.activeTab === "notes";
    // Notes owns the full tab height: the textarea grows with the card and
    // the save button stays anchored above the footer.
    this.tabContent.classList.toggle("lm-info-card__tab-content--notes", isNotes);
    if (isNotes) this.renderNotes();
    else if (this.activeTab === "curve") this.curveEditor.render(this.tabContent);
    else if (this.activeTab === "stages") this.stagesEditor.render(this.tabContent);
    else if (this.activeTab === "blocks") this.blocksEditor.render(this.tabContent);
    else if (this.activeTab === "description") this.renderDescription();
    else this.renderOverview();
  }

  renderOverview() {
    const details = this.details;
    const entry = this.currentEntry();
    const header = el("div", "lm-info-card__identity");
    if (details.preview_url) {
      const video = isVideoPreviewUrl(details.preview_url);
      const preview = el(video ? "video" : "img", "lm-info-card__preview");
      preview.src = details.preview_url;
      if (video) {
        preview.muted = true;
        preview.loop = true;
        preview.autoplay = true;
        preview.playsInline = true;
      } else {
        preview.alt = "";
      }
      header.appendChild(preview);
    }
    const identityText = el("div", "lm-info-card__identity-text");
    const nameRow = el("div", "lm-info-card__name-row");
    nameRow.appendChild(el("h2", "lm-info-card__name", details.model_name || this.loraName));
    nameRow.appendChild(this.buildFavoriteButton(details));
    identityText.appendChild(nameRow);
    const baseModel = !details.base_model || details.base_model === "Unknown"
      ? t("infoCard.baseModelUnknown", "Base model unknown")
      : details.base_model;
    identityText.appendChild(el("div", "lm-info-card__meta", baseModel));
    const relativePath = [details.folder, details.file_name].filter(Boolean).join("/") || this.loraName;
    identityText.appendChild(el("div", "lm-info-card__path", relativePath));
    const badges = this.badgeRow(details);
    if (badges) identityText.appendChild(badges);
    header.appendChild(identityText);
    this.tabContent.appendChild(header);

    if (entry) {
      const strengths = el("section", "lm-info-card__section");
      strengths.appendChild(el("h3", "lm-info-card__heading", t("infoCard.currentRow", "Current row")));
      const followsCurve = this.supportsCurve() && rowFollowsCurve(entry.curve);
      const followsStages = this.supportsStages() && rowFollowsStages(entry.stages);
      if (followsCurve) {
        const summary = el("div", "lm-info-card__strength");
        summary.appendChild(el("span", "lm-info-card__strength-label", t("infoCard.modelStrength", "Model strength")));
        const curveButton = el("button", "lm-info-card__curve-summary", t("infoCard.curveSummary", "∿ Curve"));
        curveButton.type = "button";
        curveButton.title = t("infoCard.editCurveTitle", "Edit this row's model strength curve");
        curveButton.addEventListener("click", () => this.setActiveTab("curve"));
        summary.appendChild(curveButton);
        strengths.appendChild(summary);
      } else if (followsStages) {
        const summary = el("div", "lm-info-card__strength");
        summary.appendChild(el("span", "lm-info-card__strength-label", t("infoCard.modelStrength", "Model strength")));
        const stagesButton = el("button", "lm-info-card__stages-summary", t("infoCard.stages.summary", "Stages"));
        stagesButton.type = "button";
        stagesButton.title = t("infoCard.stages.editTitle", "Edit this row's stage schedule");
        stagesButton.addEventListener("click", () => this.setActiveTab("stages"));
        summary.appendChild(stagesButton);
        strengths.appendChild(summary);
      } else {
        strengths.appendChild(this.strengthInput(t("infoCard.strength", "Strength"), "strength", entry.strength));
      }
      if (entry.expanded || Number(entry.clipStrength) !== Number(entry.strength)) {
        strengths.appendChild(this.strengthInput(t("infoCard.clipStrength", "Clip strength"), "clipStrength", entry.clipStrength));
      }
      if (this.supportsCurve() && !followsCurve) {
        const editCurve = el("button", "lm-info-card__secondary lm-info-card__curve-edit", t("infoCard.strengthCurve", "Strength curve…"));
        editCurve.type = "button";
        editCurve.addEventListener("click", () => this.setActiveTab("curve"));
        strengths.appendChild(editCurve);
      }
      if (this.supportsStages() && !followsStages) {
        const editStages = el("button", "lm-info-card__secondary lm-info-card__stages-edit", t("infoCard.stages.edit", "Stage schedule…"));
        editStages.type = "button";
        editStages.addEventListener("click", () => this.setActiveTab("stages"));
        strengths.appendChild(editStages);
      }
      this.tabContent.appendChild(strengths);
    } else {
      this.tabContent.appendChild(el("div", "lm-info-card__warning", t("infoCard.notOnNode", "This LoRA is no longer on the node. Metadata is read-only.")));
    }

    const triggerSection = el("section", "lm-info-card__section");
    triggerSection.appendChild(el("h3", "lm-info-card__heading", t("infoCard.triggerWords", "Trigger words")));
    const words = details.civitai?.trainedWords || [];
    const chips = el("div", "lm-info-card__chips");
    if (words.length) {
      words.forEach((word) => chips.appendChild(this.triggerWordChip(word)));
    } else {
      chips.appendChild(el("span", "lm-info-card__empty", t("infoCard.noTriggerWords", "No trigger words in the local metadata.")));
    }
    triggerSection.appendChild(chips);
    this.tabContent.appendChild(triggerSection);

    const licenseSection = this.licenseSection();
    if (licenseSection) this.tabContent.appendChild(licenseSection);

    const usage = formatUsageTips(details);
    if (usage) {
      const usageSection = el("section", "lm-info-card__section");
      usageSection.appendChild(el("h3", "lm-info-card__heading", t("infoCard.usageTips", "Usage tips")));
      usageSection.appendChild(el("div", "lm-info-card__usage", usage));
      this.tabContent.appendChild(usageSection);
    }
  }

  /**
   * A trigger word chip doubles as a copy button, mirroring the manager's
   * click-to-copy trigger word tags: the word and a copy icon. The card's
   * status line is the feedback surface, so the shared helper's success toast
   * is suppressed. The icon uses Material Design Icons because that is the
   * icon font the ComfyUI page loads (the manager's Font Awesome copy glyph
   * is not available inside the canvas UI).
   */
  triggerWordChip(word) {
    const label = word == null ? "" : String(word);
    const button = el("button", "lm-info-card__chip lm-info-card__chip--copy");
    button.type = "button";
    button.title = t("infoCard.copyTriggerWordTitle", 'Copy "{word}"', { word: label });
    button.setAttribute("aria-label", t("infoCard.copyTriggerWordAriaLabel", "Copy trigger word: {word}", { word: label }));
    button.appendChild(el("span", "lm-info-card__chip-label", label));
    const icon = el("i", "mdi mdi-content-copy lm-info-card__chip-copy-icon");
    icon.setAttribute("aria-hidden", "true");
    button.appendChild(icon);
    button.addEventListener("click", async () => {
      const copied = await copyToClipboard(label, "");
      if (!copied) {
        this.setStatus(t("infoCard.copyFailed", "Could not copy the trigger word"));
        return;
      }
      button.classList.add("is-copied");
      window.setTimeout(() => button.classList.remove("is-copied"), 1200);
    });
    return button;
  }

  badgeRow(details) {
    const badges = [];
    if (details.update_available) {
      badges.push({
        className: "lm-info-card__badge lm-info-card__badge--update",
        label: t("infoCard.updateAvailable", "↑ Update available"),
        title: t("infoCard.updateAvailableTitle", "An update to this LoRA is available on its source site"),
      });
    }
    if (details.exclude) {
      badges.push({
        className: "lm-info-card__badge lm-info-card__badge--muted",
        label: t("infoCard.excluded", "Excluded"),
        title: t("infoCard.excludedTitle", "This LoRA is excluded from the library views"),
      });
    }
    if (details.skip_metadata_refresh) {
      badges.push({
        className: "lm-info-card__badge lm-info-card__badge--muted",
        label: t("infoCard.metadataRefreshSkipped", "Metadata refresh skipped"),
        title: t("infoCard.metadataRefreshSkippedTitle", "Metadata refresh is disabled for this LoRA"),
      });
    }
    if (!badges.length) {
      return null;
    }

    const row = el("div", "lm-info-card__badges");
    for (const { className, label, title } of badges) {
      const badge = el("span", className, label);
      badge.title = title;
      row.appendChild(badge);
    }
    return row;
  }

  buildFavoriteButton(details) {
    const button = el("button", "lm-info-card__favorite");
    button.type = "button";
    this.updateFavoriteButton(button, details.favorite === true);
    button.addEventListener("click", () => this.toggleFavorite(button));
    return button;
  }

  updateFavoriteButton(button, isFavorite) {
    button.classList.toggle("is-favorite", isFavorite);
    button.textContent = isFavorite ? "★" : "☆";
    const label = isFavorite ? t("infoCard.removeFromFavorites", "Remove from favorites") : t("infoCard.addToFavorites", "Add to favorites");
    button.title = label;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(isFavorite));
  }

  async toggleFavorite(button) {
    if (this.savingFavorite) return;
    if (!this.details?.file_path) {
      this.setStatus(t("infoCard.outsideLibrary", "This LoRA is outside the managed library"));
      return;
    }

    const nextFavorite = this.details.favorite !== true;
    this.savingFavorite = true;
    button.disabled = true;
    try {
      await saveLoraFavorite(this.details.file_path, nextFavorite);
      this.details.favorite = nextFavorite;
      this.updateFavoriteButton(button, nextFavorite);
    } catch (error) {
      this.setStatus(error.message);
    } finally {
      this.savingFavorite = false;
      button.disabled = false;
    }
  }

  licenseSection() {
    // The cached bitfield defaults to "all allowed" when no CivitAI license
    // metadata was ever seen, so only render icons backed by real fields.
    const licenseFlags = parseLicenseFlags(this.details?.license_flags);
    if (licenseFlags === null || !hasLicenseMetadata(this.details?.civitai)) {
      return null;
    }

    const useNew = this.useNewLicenseIcons !== false;
    const icons = useNew
      ? buildNewLicenseIconData(licenseFlags)
      : buildLicenseIconData(licenseFlags);
    if (!icons.length) {
      return null;
    }

    const section = el("section", "lm-info-card__section");
    section.appendChild(el("h3", "lm-info-card__heading", t("infoCard.license", "License")));
    const row = el("div", "lm-info-card__license");
    row.setAttribute("role", "group");
    row.setAttribute(
      "aria-label",
      useNew
        ? t("infoCard.licensePermissions", "License permissions")
        : t("infoCard.licenseRestrictions", "License restrictions")
    );
    for (const descriptor of icons) {
      row.appendChild(
        useNew
          ? createNewLicenseIconElement(descriptor, "lm-info-card__license-icon-new")
          : createLicenseIconElement(descriptor, "lm-info-card__license-icon")
      );
    }
    section.appendChild(row);
    return section;
  }

  strengthInput(label, field, value) {
    const row = el("div", "lm-info-card__strength");
    row.appendChild(el("span", "lm-info-card__strength-label", label));
    const grip = el("span", "lm-info-card__strength-grip", "↔");
    grip.title = t("infoCard.dragHint", "Drag horizontally to adjust");
    grip.setAttribute("aria-hidden", "true");
    row.appendChild(grip);

    const input = el("input", "lm-info-card__number");
    input.type = "number";
    input.step = "0.05";
    input.value = Number(value ?? 1).toFixed(2);
    input.setAttribute("aria-label", label);
    input.addEventListener("change", () => {
      if (!updateLoraStrength(this.widget, this.loraName, field, input.value)) {
        this.setStatus(t("infoCard.rowMissing", "The LoRA row no longer exists"));
        return;
      }
      input.value = Number(input.value).toFixed(2);
    });
    row.appendChild(input);
    this.bindStrengthDrag(row, input, field);
    return row;
  }

  /**
   * Horizontal drag on the row adjusts the value live, mirroring the strength
   * drag on a LoRA widget entry: 0.001 per pixel, clamped to [-10, 10], with
   * the widget callback committed once on release.
   */
  bindStrengthDrag(row, input, field) {
    this.bindValueDrag(row, input, {
      readValue: () => this.currentEntry()?.[field] ?? null,
      updateValue: (value, commit) => updateLoraStrength(
        this.widget,
        this.loraName,
        field,
        value,
        { commit },
      ),
    });
  }

  bindValueDrag(row, input, {
    readValue, updateValue, onCommitted, min = -10, max = 10, sensitivity = 0.001, decimals = 2,
  }) {
    const DRAG_THRESHOLD = 3;
    let pointerId = null;
    let startX = 0;
    let startValue = 0;
    let moved = false;

    const reset = () => {
      if (pointerId === null) return;
      const activePointerId = pointerId;
      const wasMoved = moved;
      pointerId = null;
      moved = false;
      try { row.releasePointerCapture(activePointerId); } catch { /* already released */ }
      row.classList.remove("is-dragging");
      document.body.classList.remove("lm-lora-strength-dragging");
      try {
        if (wasMoved) {
          this.widget.__dragActive = false;
          this.widget.value = this.widget.value;
          this.widget.callback?.(this.widget.value);
          onCommitted?.();
        }
      } finally {
        this.widget.__dragActive = false;
      }
    };

    row.addEventListener("pointerdown", (event) => {
      if (input.disabled || event.button !== 0 || event.target.closest("input")) return;
      const active = document.activeElement;
      if (active?.matches?.(".lm-info-card__number")) active.blur();
      const rawValue = readValue();
      if (rawValue === null || rawValue === undefined) {
        this.setStatus(t("infoCard.rowMissing", "The LoRA row no longer exists"));
        return;
      }
      const currentValue = Number(rawValue);
      if (!Number.isFinite(currentValue)) return;
      pointerId = event.pointerId;
      startX = event.clientX;
      startValue = currentValue;
      moved = false;
      this.widget.__dragActive = true;
      try { row.setPointerCapture(event.pointerId); } catch { /* older frontend */ }
      event.preventDefault();
    });

    row.addEventListener("pointermove", (event) => {
      if (pointerId === null || event.pointerId !== pointerId) return;
      const deltaX = event.clientX - startX;
      if (!moved && Math.abs(deltaX) < DRAG_THRESHOLD) return;
      if (!moved) {
        moved = true;
        row.classList.add("is-dragging");
        document.body.classList.add("lm-lora-strength-dragging");
      }
      event.preventDefault();
      const nextValue = Math.max(
        min,
        Math.min(max, Number((startValue + deltaX * sensitivity).toFixed(decimals)))
      );
      const updated = updateValue(nextValue, false);
      if (updated === false) {
        reset();
        return;
      }
      const displayed = typeof updated === "number" && Number.isFinite(updated) ? updated : nextValue;
      input.value = displayed.toFixed(decimals);
    });

    row.addEventListener("pointerup", reset);
    row.addEventListener("pointercancel", reset);
    row.addEventListener("lostpointercapture", reset);
  }

  notesDirty() {
    return this.notesDraft !== null && this.notesDraft !== this.originalNotes;
  }

  renderNotes() {
    const section = el("section", "lm-info-card__notes-section");
    section.appendChild(el("h3", "lm-info-card__heading", t("infoCard.yourNotes", "Your notes")));
    const textarea = el("textarea", "lm-info-card__notes");
    textarea.value = this.notesDraft ?? this.originalNotes;
    textarea.placeholder = t("infoCard.notesPlaceholder", "Add notes about this LoRA…");
    textarea.disabled = this.savingNotes || !this.details.file_path;
    textarea.addEventListener("input", () => {
      this.notesDraft = textarea.value;
      save.disabled = !this.notesDirty() || this.savingNotes;
    });
    section.appendChild(textarea);
    const save = el("button", "lm-info-card__primary", this.savingNotes ? t("infoCard.saving", "Saving…") : t("infoCard.saveNotes", "Save notes"));
    save.type = "button";
    save.disabled = !this.notesDirty() || this.savingNotes || !this.details.file_path;
    save.addEventListener("click", () => this.saveNotes());
    section.appendChild(save);
    this.tabContent.appendChild(section);
  }

  async saveNotes() {
    if (!this.notesDirty() || this.savingNotes) return;
    this.savingNotes = true;
    const save = this.tabContent.querySelector(".lm-info-card__primary");
    if (save) {
      save.disabled = true;
      save.textContent = t("infoCard.saving", "Saving…");
    }
    try {
      await saveLoraNotes(this.details.file_path, this.notesDraft);
      this.originalNotes = this.notesDraft;
      this.details.notes = this.originalNotes;
    } catch (error) {
      this.setStatus(error.message);
    } finally {
      this.savingNotes = false;
      if (this.activeTab === "notes") this.renderActiveTab();
    }
  }

  renderDescription() {
    const sections = [
      [t("infoCard.aboutVersion", "About this version"), this.details.description || this.details.civitai?.description],
      [t("infoCard.modelDescription", "Model description"), this.details.modelDescription || this.details.civitai?.model?.description],
    ];
    let hasContent = false;
    for (const [heading, value] of sections) {
      if (!value) continue;
      hasContent = true;
      const section = el("section", "lm-info-card__description-section");
      section.appendChild(el("h3", "lm-info-card__heading", heading));
      const content = el("div", "lm-info-card__description");
      content.innerHTML = sanitizeDescriptionHtml(value);
      section.appendChild(content);
      this.tabContent.appendChild(section);
    }
    if (!hasContent) {
      this.tabContent.appendChild(el("div", "lm-info-card__empty", t("infoCard.noDescription", "No description in the local metadata.")));
    }
  }

  renderFooter() {
    const { footer } = this.panel;
    footer.replaceChildren();
    const full = el("button", "lm-info-card__secondary", t("infoCard.fullDetails", "Full details"));
    full.type = "button";
    full.addEventListener("click", () => openLoraManager(this.details?.file_path || ""));
    footer.appendChild(full);

    if (this.details?.file_path) {
      const refresh = el("button", "lm-info-card__secondary", t("infoCard.refresh", "↻ Refresh"));
      refresh.type = "button";
      refresh.title = t("infoCard.refreshTitle", "Refresh metadata from the configured remote provider");
      refresh.addEventListener("click", async () => {
        if (this.notesDirty()) {
          this.setStatus(t("infoCard.saveNotesFirst", "Save your notes before refreshing metadata"));
          return;
        }
        refresh.disabled = true;
        refresh.textContent = t("infoCard.refreshing", "Refreshing…");
        try {
          await refreshLoraMetadata(this.details.file_path);
          await this.loadDetails();
        } catch (error) {
          this.setStatus(error.message);
        } finally {
          refresh.disabled = false;
          refresh.textContent = t("infoCard.refresh", "↻ Refresh");
        }
      });
      footer.appendChild(refresh);
    }

    if (this.currentEntry()) {
      const replace = el("button", "lm-info-card__secondary", t("infoCard.replace", "Replace…"));
      replace.type = "button";
      replace.addEventListener("click", () => {
        const { node, loraName } = this;
        this.close();
        openLoraQuickPanel({ node, replaceName: loraName });
      });
      footer.appendChild(replace);
    }
  }

  setStatus(message, type = "error") {
    if (message) showToast(message, type);
  }
}

export function openLoraInfoCard(options) {
  if (activeInfoCard?.widget === options.widget
      && activeInfoCard.loraName === options.loraName) {
    activeInfoCard.close();
    return null;
  }
  activeInfoCard?.close();
  activeInfoCard = new LoraInfoCard(options).open();
  return activeInfoCard;
}

export function closeLoraInfoCardFor(widget) {
  if (activeInfoCard?.widget === widget) activeInfoCard.close();
}

export function closeLoraInfoCard() {
  activeInfoCard?.close();
}

// The card's tabs, headings and actions are created when it opens, so a
// language switch closes it; reopening renders the new language.
onLocaleChange(closeLoraInfoCard);

app.registerExtension({
  name: "LoraManager.LoraInfoCard",
  afterConfigureGraph() {
    closeLoraInfoCard();
  },
});
