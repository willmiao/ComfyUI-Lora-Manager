import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSelectDropdown } from '../../../static/js/components/shared/SelectDropdown.js';

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn();
}

function mountSelect({ disabled = false } = {}) {
  document.body.innerHTML = `
    <div class="field">
      <label>Sampler</label>
      <select id="sampler" aria-label="Sampler"${disabled ? ' disabled' : ''}>
        <option value="euler">euler</option>
        <option value="dpmpp_2m" selected>dpmpp_2m</option>
        <option value="dpmpp_2m_sde_gpu">dpmpp_2m_sde_gpu</option>
      </select>
    </div>`;
  const select = document.getElementById('sampler');
  const dropdown = createSelectDropdown(select);
  return { select, dropdown };
}

describe('SelectDropdown', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('mirrors the selected option into a custom trigger', () => {
    const { dropdown } = mountSelect();

    expect(document.querySelector('.lm-select')).toBe(dropdown.element);
    expect(dropdown.trigger.getAttribute('role')).toBe('combobox');
    expect(dropdown.trigger.getAttribute('aria-expanded')).toBe('false');
    expect(dropdown.trigger.textContent).toContain('dpmpp_2m');
    expect(document.querySelectorAll('.lm-select-menu').length).toBe(1);
    expect(document.body.contains(dropdown.menu)).toBe(true);
  });

  it('opens on click and commits the clicked option through change events', () => {
    const { select, dropdown } = mountSelect();
    const onInput = vi.fn();
    const onChange = vi.fn();
    select.addEventListener('input', onInput);
    select.addEventListener('change', onChange);

    dropdown.trigger.click();
    expect(dropdown.menu.classList.contains('is-open')).toBe(true);
    expect(dropdown.trigger.getAttribute('aria-expanded')).toBe('true');

    const options = [...dropdown.menu.querySelectorAll('.lm-select-option')];
    expect(options).toHaveLength(3);
    expect(options[1].classList.contains('is-selected')).toBe(true);

    options[2].click();

    expect(select.value).toBe('dpmpp_2m_sde_gpu');
    expect(dropdown.trigger.textContent).toContain('dpmpp_2m_sde_gpu');
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(dropdown.menu.classList.contains('is-open')).toBe(false);
  });

  it('supports keyboard navigation and Escape', () => {
    const { select, dropdown } = mountSelect();

    dropdown.trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(dropdown.menu.classList.contains('is-open')).toBe(true);

    dropdown.trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    dropdown.trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(select.value).toBe('dpmpp_2m_sde_gpu');
    expect(dropdown.menu.classList.contains('is-open')).toBe(false);

    dropdown.trigger.click();
    dropdown.trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(dropdown.menu.classList.contains('is-open')).toBe(false);
  });

  it('closes on an outside pointerdown', () => {
    const { dropdown } = mountSelect();
    dropdown.trigger.click();
    expect(dropdown.menu.classList.contains('is-open')).toBe(true);

    document.dispatchEvent(new Event('pointerdown', { bubbles: true }));

    expect(dropdown.menu.classList.contains('is-open')).toBe(false);
  });

  it('keeps the trigger label and disabled state in sync through the public API', () => {
    const { select, dropdown } = mountSelect();

    dropdown.setValue('euler');
    expect(select.value).toBe('euler');
    expect(dropdown.trigger.textContent).toContain('euler');

    dropdown.setDisabled(true);
    expect(dropdown.trigger.disabled).toBe(true);
    expect(dropdown.element.classList.contains('is-disabled')).toBe(true);

    dropdown.setDisabled(false);
    expect(dropdown.trigger.disabled).toBe(false);
    expect(dropdown.element.classList.contains('is-disabled')).toBe(false);
  });

  it('can display disabled options without committing them', () => {
    document.body.innerHTML = `
      <select id="sampler">
        <option value="euler">euler</option>
        <option value="disabled" disabled>disabled</option>
      </select>`;
    const select = document.getElementById('sampler');
    const dropdown = createSelectDropdown(select);
    dropdown.trigger.click();

    const disabledOption = [...dropdown.menu.querySelectorAll('.lm-select-option')]
      .find((item) => item.dataset.index === '1');
    expect(disabledOption.classList.contains('is-disabled')).toBe(true);

    disabledOption.click();

    expect(select.value).toBe('euler');
    expect(dropdown.menu.classList.contains('is-open')).toBe(true);
  });

  it('renders optgroup labels and keeps option order', () => {
    document.body.innerHTML = `
      <select id="sampler">
        <optgroup label="Common">
          <option value="euler" selected>euler</option>
        </optgroup>
        <optgroup label="DPM++">
          <option value="dpmpp_2m">dpmpp_2m</option>
        </optgroup>
      </select>`;
    const select = document.getElementById('sampler');
    const dropdown = createSelectDropdown(select);
    dropdown.trigger.click();

    const labels = [...dropdown.menu.querySelectorAll('.lm-select-group-label')]
      .map((label) => label.textContent);
    expect(labels).toEqual(['Common', 'DPM++']);

    dropdown.menu.querySelectorAll('.lm-select-option')[1].click();
    expect(select.value).toBe('dpmpp_2m');
  });

  it('restores the native select when destroyed', () => {
    const { select, dropdown } = mountSelect();
    const menu = dropdown.menu;

    dropdown.destroy();

    expect(document.getElementById('sampler')).toBe(select);
    expect(select.classList.contains('lm-select-native')).toBe(false);
    expect(select.hasAttribute('aria-hidden')).toBe(false);
    expect(select.hasAttribute('tabindex')).toBe(false);
    expect(document.body.contains(menu)).toBe(false);
    expect(document.querySelector('.lm-select')).toBe(null);
  });
});
