import { t } from "./i18n.js";

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function createInfoCardSwitch({ checked, label, onChange }) {
  const root = el("div", "lm-info-card__switch-control");
  const button = el("button", "lm-info-card__switch");
  button.type = "button";
  button.setAttribute("role", "switch");
  button.setAttribute("aria-checked", String(checked));
  button.setAttribute("aria-label", label);
  const track = el("span", "lm-info-card__switch-track");
  track.setAttribute("aria-hidden", "true");
  track.appendChild(el("span", "lm-info-card__switch-thumb"));
  button.appendChild(track);
  button.addEventListener("click", () => onChange(!checked));
  root.append(
    button,
    el("span", "", checked ? t("infoCard.switchOn", "On") : t("infoCard.switchOff", "Off")),
  );
  return { root, button };
}
