import { describe, it, expect, beforeEach, vi } from 'vitest';

const { APP_MODULE, API_MODULE, toastAdd } = vi.hoisted(() => ({
  APP_MODULE: new URL('../../../scripts/app.js', import.meta.url).pathname,
  API_MODULE: new URL('../../../scripts/api.js', import.meta.url).pathname,
  toastAdd: vi.fn(),
}));

vi.mock(APP_MODULE, () => ({
  app: {
    graph: {},
    extensionManager: {
      toast: { add: toastAdd },
    },
  },
}));

const { fetchApiMock } = vi.hoisted(() => ({ fetchApiMock: vi.fn() }));
vi.mock(API_MODULE, () => ({
  api: { fetchApi: fetchApiMock },
}));

import { handleAnimaLoraWarning } from '../../../web/comfyui/loras_widget_utils.js';

describe('handleAnimaLoraWarning', () => {
  beforeEach(() => {
    toastAdd.mockClear();
  });

  it('shows the backend warning as a ComfyUI toast', () => {
    handleAnimaLoraWarning({
      type: 'anima_lora_warning',
      severity: 'warn',
      summary: 'Anima LoRA skipped',
      message: 'LoRA "x" was trained for a different Anima version.',
    });

    expect(toastAdd).toHaveBeenCalledTimes(1);
    expect(toastAdd.mock.calls[0][0]).toMatchObject({
      severity: 'warn',
      summary: 'Anima LoRA skipped',
      detail: 'LoRA "x" was trained for a different Anima version.',
    });
  });

  it('falls back to a generic summary when the backend omits one', () => {
    handleAnimaLoraWarning({ message: 'no summary' });

    expect(toastAdd.mock.calls[0][0]).toMatchObject({
      severity: 'warn',
      summary: 'LoRA Manager',
      detail: 'no summary',
    });
  });

  it('ignores messages without text', () => {
    handleAnimaLoraWarning({ type: 'anima_lora_warning' });
    handleAnimaLoraWarning(null);

    expect(toastAdd).not.toHaveBeenCalled();
  });

  it('collapses repeated identical warnings', () => {
    handleAnimaLoraWarning({ message: 'same warning' });
    handleAnimaLoraWarning({ message: 'same warning' });

    expect(toastAdd).toHaveBeenCalledTimes(1);
  });

  it('keeps different warnings visible', () => {
    handleAnimaLoraWarning({ message: 'first warning' });
    handleAnimaLoraWarning({ message: 'second warning' });

    expect(toastAdd).toHaveBeenCalledTimes(2);
  });
});
