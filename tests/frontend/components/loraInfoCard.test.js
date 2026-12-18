import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  APP_MODULE,
  UTILS_MODULE,
  LORA_UTILS_MODULE,
  CANVAS_API_MODULE,
  STYLES_MODULE,
  QUICK_PANEL_MODULE,
  MEDIA_MODULE,
  INFO_CARD_MODULE,
} = vi.hoisted(() => ({
  APP_MODULE: new URL('../../../scripts/app.js', import.meta.url).pathname,
  UTILS_MODULE: new URL('../../../web/comfyui/utils.js', import.meta.url).pathname,
  LORA_UTILS_MODULE: new URL('../../../web/comfyui/loras_widget_utils.js', import.meta.url).pathname,
  CANVAS_API_MODULE: new URL('../../../web/comfyui/lora_canvas_api.js', import.meta.url).pathname,
  STYLES_MODULE: new URL('../../../web/comfyui/lm_styles_loader.js', import.meta.url).pathname,
  QUICK_PANEL_MODULE: new URL('../../../web/comfyui/lora_quick_panel.js', import.meta.url).pathname,
  MEDIA_MODULE: new URL('../../../web/comfyui/mediaTypes.js', import.meta.url).pathname,
  INFO_CARD_MODULE: new URL('../../../web/comfyui/lora_info_card.js', import.meta.url).pathname,
}));

const { appMock, apiMocks, quickMock, loraUtilsMock } = vi.hoisted(() => ({
  appMock: { registerExtension: vi.fn(), canvas: {} },
  apiMocks: {
    fetchLoraDetails: vi.fn(),
    fetchLoraBlockWeightSchema: vi.fn(),
    formatUsageTips: vi.fn(() => 'Strength 0.7'),
    openLoraManager: vi.fn(),
    refreshLoraMetadata: vi.fn(),
    saveLoraFavorite: vi.fn(),
    saveLoraNotes: vi.fn(),
  },
  quickMock: { openLoraQuickPanel: vi.fn() },
  loraUtilsMock: { copyToClipboard: vi.fn(), showToast: vi.fn() },
}));

vi.mock(APP_MODULE, () => ({ app: appMock }));
vi.mock(UTILS_MODULE, () => ({
  LORA_PATTERN: /<lora:([^:>]+):([^:>]+)(?::([^:>]+))?>/,
}));
vi.mock(LORA_UTILS_MODULE, () => ({
  ...loraUtilsMock,
  normalizeLoraNameKey: (name) => String(name || '').replace(/\.(safetensors|ckpt|pt|bin)$/i, ''),
  syncClipStrengthIfCollapsed: (entry) => {
    if (entry.expanded === false) entry.clipStrength = entry.strength;
    return entry;
  },
}));
vi.mock(CANVAS_API_MODULE, () => apiMocks);
vi.mock(STYLES_MODULE, () => ({ ensureLmStyles: vi.fn() }));
vi.mock(QUICK_PANEL_MODULE, () => quickMock);
vi.mock(MEDIA_MODULE, () => ({ isVideoPreviewUrl: vi.fn(() => false) }));

function makeWidget(entryOverrides = {}) {
  return {
    value: [{
      name: 'astral',
      strength: '0.50',
      clipStrength: '0.50',
      active: true,
      expanded: false,
      ...entryOverrides,
    }],
    callback: vi.fn(),
  };
}

function makeAnchor() {
  const nodeElement = document.createElement('div');
  nodeElement.dataset.nodeId = '1';
  nodeElement.getBoundingClientRect = vi.fn(() => ({
    left: 100,
    top: 60,
    right: 500,
    bottom: 500,
    width: 400,
    height: 440,
  }));
  const container = document.createElement('div');
  container.className = 'lm-loras-container';
  const row = document.createElement('div');
  row.className = 'lm-lora-entry';
  row.dataset.loraName = 'astral';
  container.appendChild(row);
  nodeElement.appendChild(container);
  document.body.appendChild(nodeElement);
  return row;
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('LoRA info card', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.innerWidth = 1024;
    window.innerHeight = 768;
    vi.clearAllMocks();
    appMock.canvas = {};
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    apiMocks.fetchLoraDetails.mockResolvedValue({
      model_name: 'Astral Portrait',
      base_model: 'Flux',
      file_name: 'astral.safetensors',
      file_path: '/models/astral.safetensors',
      notes: 'Original notes',
      description: 'Version description',
      modelDescription: 'Model description',
      usage_tips: { strength: 0.7 },
      civitai: { trainedWords: ['astral', 'cinematic'] },
    });
    apiMocks.fetchLoraBlockWeightSchema.mockResolvedValue({
      kind: 'unet',
      groups: ['IN', 'MID', 'OUT'],
      blocks: [
        { id: 'IN04', group: 'IN', index: 4 },
        { id: 'MID01', group: 'MID', index: 1 },
        { id: 'OUT03', group: 'OUT', index: 3 },
      ],
    });
    apiMocks.saveLoraNotes.mockResolvedValue({ success: true });
    apiMocks.saveLoraFavorite.mockResolvedValue({ success: true });
    loraUtilsMock.copyToClipboard.mockResolvedValue(true);
  });

  it('updates strength and the collapsed clip strength through the widget', async () => {
    const { updateLoraStrength } = await import(INFO_CARD_MODULE);
    const widget = makeWidget();

    expect(updateLoraStrength(widget, 'astral', 'strength', '0.75')).toBe(true);

    expect(widget.value[0]).toMatchObject({ strength: '0.75', clipStrength: '0.75' });
    expect(widget.callback).toHaveBeenCalledOnce();
  });

  it('tints the card with the node colours and tracks later edits', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const node = { id: 1, color: '#323', bgcolor: '#535' };
    const card = new LoraInfoCard({
      node,
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();

    const element = card.panel.element;
    expect(element.style.getPropertyValue('--lm-panel-header-bg')).toBe('#332233');
    const body = element.style.getPropertyValue('--lm-surface');
    expect(body).toMatch(/^#[0-9a-f]{6}$/);
    // The body is a wash of the node colour, not the colour itself.
    expect(body).not.toBe('#553355');

    node.bgcolor = '#335';
    card.followAnchor();
    expect(element.style.getPropertyValue('--lm-surface')).not.toBe(body);

    delete node.bgcolor;
    delete node.color;
    card.followAnchor();
    expect(element.style.getPropertyValue('--lm-surface')).toBe('');
    card.close();
  });

  it('adjusts strength by dragging horizontally on the row', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget();
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    const row = card.tabContent.querySelector('.lm-info-card__strength');
    const input = row.querySelector('input');

    row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 100, button: 0, pointerId: 11 }));
    row.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 150, pointerId: 11 }));

    expect(widget.value[0].strength).toBe('0.55');
    expect(input.value).toBe('0.55');
    expect(row.classList.contains('is-dragging')).toBe(true);
    expect(document.body.classList.contains('lm-lora-strength-dragging')).toBe(true);
    expect(widget.callback).not.toHaveBeenCalled();

    row.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 150, pointerId: 11 }));

    expect(widget.callback).toHaveBeenCalledOnce();
    expect(row.classList.contains('is-dragging')).toBe(false);
    expect(document.body.classList.contains('lm-lora-strength-dragging')).toBe(false);
    expect(widget.__dragActive).toBe(false);
    expect(loraUtilsMock.showToast).not.toHaveBeenCalled();
    card.close();
  });

  it('adjusts clip strength independently when the clip row is visible', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget({ expanded: true, clipStrength: '0.40' });
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    const rows = card.tabContent.querySelectorAll('.lm-info-card__strength');
    expect(rows).toHaveLength(2);
    const clipRow = rows[1];

    clipRow.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 100, button: 0, pointerId: 12 }));
    clipRow.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 200, pointerId: 12 }));
    clipRow.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 200, pointerId: 12 }));

    expect(widget.value[0].strength).toBe('0.50');
    expect(widget.value[0].clipStrength).toBe('0.50');
    expect(widget.callback).toHaveBeenCalledOnce();
    card.close();
  });

  it('does not start a strength drag from the number input', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget();
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    const row = card.tabContent.querySelector('.lm-info-card__strength');
    const input = row.querySelector('input');
    input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 100, button: 0, pointerId: 13 }));
    row.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 200, pointerId: 13 }));

    expect(widget.value[0].strength).toBe('0.50');
    expect(widget.callback).not.toHaveBeenCalled();
    expect(row.classList.contains('is-dragging')).toBe(false);
    card.close();
  });

  it('opens the Curve tab directly and enables a flat curve without changing strengths', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget({ expanded: true, clipStrength: '0.20' });
    const card = new LoraInfoCard({
      node: { id: 1, comfyClass: 'Lora Loader (LoraManager)' },
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
      initialTab: 'curve',
    }).open();
    await card.loadDetails();

    expect(card.activeTab).toBe('curve');
    expect(Object.keys(card.tabButtons)).toEqual(['overview', 'notes', 'description', 'curve', 'blocks']);
    expect(card.tabButtons.curve.getAttribute('aria-pressed')).toBe('true');
    const switchSelector = 'button[role="switch"][aria-label="Enable strength curve"]';
    const toggle = card.tabContent.querySelector(switchSelector);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(card.tabContent.querySelector('.lm-curve-editor').classList.contains('is-disabled')).toBe(true);
    expect(card.tabContent.textContent).toContain('CLIP strength remains fixed at 0.20');
    expect(card.tabContent.textContent).toContain('Saved in this workflow');

    toggle.click();
    expect(widget.value[0].curve).toMatchObject({ enabled: true, low: 0.5, high: 0.5 });
    expect(widget.value[0].strength).toBe('0.50');
    expect(widget.value[0].clipStrength).toBe('0.20');
    expect(card.tabContent.querySelector(switchSelector).getAttribute('aria-checked')).toBe('true');

    card.tabContent.querySelector(switchSelector).click();
    expect(widget.value[0].curve.enabled).toBe(false);
    expect(card.tabContent.querySelectorAll('.lm-info-card__curve')).toHaveLength(1);
    card.tabContent.querySelector(switchSelector).click();
    expect(widget.value[0].curve.enabled).toBe(true);
    expect(card.tabContent.querySelectorAll('.lm-info-card__curve')).toHaveLength(1);
    expect(widget.callback).toHaveBeenCalledTimes(3);
    expect(loraUtilsMock.showToast).not.toHaveBeenCalled();

    card.tabButtons.overview.click();
    expect(card.tabContent.querySelector('.lm-info-card__curve-summary').textContent).toBe('∿ Curve');
    card.close();
  });

  it('uses the shared row drag behavior for the selected curve point', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget({
      curve: { enabled: true, points: '[[0,1],[1,1]]', low: 0, high: 0.5 },
    });
    const card = new LoraInfoCard({
      node: { id: 1, comfyClass: 'Lora Loader (LoraManager)' },
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
      initialTab: 'curve',
    }).open();
    await card.loadDetails();
    const input = card.tabContent.querySelector('input[aria-label="Selected point model strength"]');
    const row = input.closest('.lm-info-card__strength');
    const grip = row.querySelector('.lm-info-card__strength-grip');
    widget.callback.mockClear();

    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 100, pointerId: 15 }));
    row.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 60, pointerId: 15 }));

    expect(input.value).toBe('0.46');
    expect(widget.value[0].curve).toMatchObject({ low: 0.46, high: 0.5 });
    expect(JSON.parse(widget.value[0].curve.points)).toEqual([[0, 0], [1, 1]]);
    expect(widget.callback).not.toHaveBeenCalled();
    expect(row.classList.contains('is-dragging')).toBe(true);

    row.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 15 }));
    expect(widget.callback).toHaveBeenCalledOnce();
    expect(row.classList.contains('is-dragging')).toBe(false);
    expect(loraUtilsMock.showToast).not.toHaveBeenCalled();
    card.close();
  });

  it('keeps numeric editing focus and row dragging mutually exclusive', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget({
      curve: { enabled: true, points: '[[0,1],[0.5,0.5],[1,0]]', low: 0, high: 1 },
    });
    const card = new LoraInfoCard({
      node: { id: 1, comfyClass: 'Lora Loader (LoraManager)' },
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
      initialTab: 'curve',
    }).open();
    await card.loadDetails();
    const stage = card.tabContent.querySelector('.lm-curve-editor__stage');
    Object.defineProperties(stage, { clientWidth: { value: 300 }, clientHeight: { value: 180 } });
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 180 });
    stage.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, button: 0, clientX: 167, clientY: 79, pointerId: 16,
    }));
    stage.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 16 }));
    const strength = card.tabContent.querySelector('input[aria-label="Selected point model strength"]');
    const position = card.tabContent.querySelector('input[aria-label="Selected point position in percent"]');
    const positionRow = position.closest('.lm-info-card__strength');
    const positionGrip = positionRow.querySelector('.lm-info-card__strength-grip');
    strength.focus();

    positionGrip.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, button: 0, clientX: 100, pointerId: 17,
    }));

    expect(document.activeElement).not.toBe(strength);
    expect(document.activeElement).not.toBe(position);
    expect(positionRow.classList.contains('is-dragging')).toBe(false);
    positionRow.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 110, pointerId: 17 }));
    expect(positionRow.classList.contains('is-dragging')).toBe(true);
    positionRow.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 17 }));
    expect(document.activeElement).not.toBe(position);
    expect(positionRow.classList.contains('is-dragging')).toBe(false);
    card.close();
  });

  it('opens the Curve tab from Overview without enabling it', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget();
    const card = new LoraInfoCard({
      node: { id: 1, comfyClass: 'Lora Loader (LoraManager)' },
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
      initialTab: 'overview',
    }).open();
    await card.loadDetails();

    card.tabContent.querySelector('.lm-info-card__curve-edit').click();
    expect(card.activeTab).toBe('curve');
    expect(widget.value[0].curve).toBeUndefined();
    expect(widget.callback).not.toHaveBeenCalled();
    card.close();
  });

  it('positions the card beside the whole node with a comfortable gap', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();

    expect(card.panel.getRect().left).toBe(510);
    expect(card.panel.getRect().left - card.anchorRect().right).toBe(10);
    card.close();
  });

  it('uses the left side when the right side does not fit', async () => {
    const { computeInfoCardPosition } = await import(INFO_CARD_MODULE);
    const position = computeInfoCardPosition(
      { left: 500, right: 900, top: 60, bottom: 500 },
      { width: 410, height: 640 },
      { width: 1024, height: 768 },
    );

    expect(position).toEqual({ left: 80, top: 60 });
  });

  it('respects canvas scale within usable limits without rebuilding the editor', async () => {
    const { LoraInfoCard, getInfoCardCanvasScale } = await import(INFO_CARD_MODULE);
    expect(getInfoCardCanvasScale({ ds: { scale: 0.2 } })).toBe(0.85);
    expect(getInfoCardCanvasScale({ ds: { scale: 1.2 } })).toBe(1.2);
    expect(getInfoCardCanvasScale({ ds: { scale: 2 } })).toBe(1.35);
    expect(getInfoCardCanvasScale({ ds: { scale: 0 } })).toBe(1);

    const card = new LoraInfoCard({
      node: { id: 1, comfyClass: 'Lora Loader (LoraManager)' },
      widget: makeWidget({ curve: { enabled: true } }),
      loraName: 'astral',
      anchorElement: makeAnchor(),
      initialTab: 'curve',
    }).open();
    await card.loadDetails();
    const editor = card.curveEditor.editor;
    const renderSpy = vi.spyOn(card, 'renderActiveTab');
    appMock.canvas = { ds: { scale: 1.25 } };
    card.followAnchor();

    expect(card.panel.getScale()).toBe(1.25);
    expect(card.panel.getRect().width).toBe(410);
    expect(card.panel.getVisualRect().width).toBe(512.5);
    expect(card.panel.element.style.transform).toBe('scale(1.25)');
    expect(card.curveEditor.editor).toBe(editor);
    expect(renderSpy).not.toHaveBeenCalled();
    card.close();
  });

  it('anchors to the clicked row when App mode hides the canvas (App mode)', async () => {
    const container = document.createElement('div');
    container.id = 'graph-canvas-container';
    container.style.display = 'none';
    document.body.appendChild(container);
    appMock.canvas = { ds: { scale: 0.4 } };

    const anchor = makeAnchor();
    const nodeElement = anchor.closest('[data-node-id]');
    nodeElement.getBoundingClientRect = () => ({
      left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0,
    });
    anchor.getBoundingClientRect = () => ({
      left: 100, top: 80, right: 200, bottom: 120, width: 100, height: 40,
    });

    const { LoraInfoCard, getInfoCardCanvasScale } = await import(INFO_CARD_MODULE);
    // App mode re-hosts the widget outside the canvas transform, so the card
    // must render at its normal size instead of following the canvas zoom.
    expect(getInfoCardCanvasScale(appMock.canvas)).toBe(1);

    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: anchor,
    }).open();

    expect(card.anchorRect()).toEqual(expect.objectContaining({ left: 100, top: 80 }));
    expect(card.panel.getRect()).toMatchObject({ left: 210, top: 80 });
    card.close();
  });

  it('keeps the card open when App mode cannot resolve a visible anchor', async () => {
    const container = document.createElement('div');
    container.id = 'graph-canvas-container';
    container.style.display = 'none';
    document.body.appendChild(container);
    appMock.canvas = { ds: { scale: 0.4 } };

    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 7 },
      widget: makeWidget(),
      loraName: 'astral',
    }).open();

    expect(card.panel.isOpen()).toBe(true);
    expect(card.anchorRect()).toBeNull();
    card.close();
  });

  it('renders trigger words as copy buttons without a Send to prompt action', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    const chips = card.tabContent.querySelectorAll('button.lm-info-card__chip');
    expect(chips).toHaveLength(2);
    expect(card.tabContent.querySelectorAll('span.lm-info-card__chip')).toHaveLength(0);
    expect([...chips].map((chip) => chip.textContent)).toEqual(['astral', 'cinematic']);
    expect([...chips].every((chip) => chip.querySelector('i.mdi-content-copy'))).toBe(true);
    expect(card.panel.body.textContent).not.toContain('TriggerWord Toggle');
    expect(card.panel.body.textContent).not.toContain('Send to prompt');
    card.close();
  });

  it('copies the full trigger word when its chip is clicked', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    const chip = card.tabContent.querySelectorAll('button.lm-info-card__chip')[1];
    chip.click();
    await flush();

    expect(loraUtilsMock.copyToClipboard).toHaveBeenCalledWith('cinematic', '');
    expect(chip.classList.contains('is-copied')).toBe(true);
    expect(loraUtilsMock.showToast).not.toHaveBeenCalled();
    card.close();
  });

  it('reports a trigger word copy failure in the card status', async () => {
    loraUtilsMock.copyToClipboard.mockResolvedValue(false);
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    const chip = card.tabContent.querySelector('button.lm-info-card__chip');
    chip.click();
    await flush();

    expect(chip.classList.contains('is-copied')).toBe(false);
    expect(loraUtilsMock.showToast).toHaveBeenCalledWith('Could not copy the trigger word', 'error');
    card.close();
  });

  it('edits and saves notes through the existing LM metadata API', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();
    card.tabButtons.notes.click();

    const textarea = card.tabContent.querySelector('textarea');
    textarea.value = 'Updated notes';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    const save = card.tabContent.querySelector('button');
    expect(save.disabled).toBe(false);
    save.click();
    await flush();

    expect(apiMocks.saveLoraNotes).toHaveBeenCalledWith('/models/astral.safetensors', 'Updated notes');
    expect(card.originalNotes).toBe('Updated notes');
    expect(card.notesDirty()).toBe(false);
    card.close();
  });

  it('lets the notes editor fill the tab height', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();
    card.tabButtons.notes.click();

    expect(card.tabContent.classList.contains('lm-info-card__tab-content--notes')).toBe(true);
    expect(card.tabContent.querySelector('textarea')).not.toBeNull();

    card.tabButtons.overview.click();
    expect(card.tabContent.classList.contains('lm-info-card__tab-content--notes')).toBe(false);
    card.close();
  });

  it('shows version and model descriptions from local metadata', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();
    card.tabButtons.description.click();

    expect(card.tabContent.textContent).toContain('Version description');
    expect(card.tabContent.textContent).toContain('Model description');
    card.close();
  });

  it('stays open when the canvas outside the card is clicked', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    await new Promise((resolve) => setTimeout(resolve, 0));

    canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    expect(card.panel.isOpen()).toBe(true);
    card.close();
  });

  it('closes an open card when the same LoRA action is activated again', async () => {
    const { openLoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget();
    const node = { id: 1 };
    const card = openLoraInfoCard({
      node,
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
    });

    const result = openLoraInfoCard({
      node,
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
      initialTab: 'curve',
    });

    expect(result).toBeNull();
    expect(card.panel.isOpen()).toBe(false);
    expect(document.querySelectorAll('.lm-info-card')).toHaveLength(0);
  });

  it('remembers the last tab when another LoRA is inspected', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const first = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await first.loadDetails();
    first.tabButtons.notes.click();
    first.close();

    const second = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'another-lora',
      anchorElement: makeAnchor(),
    }).open();
    await second.loadDetails();

    expect(second.activeTab).toBe('notes');
    expect(second.tabButtons.notes.getAttribute('aria-pressed')).toBe('true');
    expect(second.tabContent.querySelector('textarea')).not.toBeNull();
    second.close();
  });

  it('renders safe description HTML like the Lora Info node', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();
    apiMocks.fetchLoraDetails.mockResolvedValue({
      model_name: 'Astral Portrait',
      file_path: '/models/astral.safetensors',
      modelDescription: '<p>Model <strong>description</strong><span style="color: rgb(64, 192, 87); background-image: url(https://example.com/bad.png)">Colored</span><img src="https://example.com/image.png"><a href="javascript:alert(1)" onclick="alert(2)">Link</a><script>alert(3)</script></p>',
    });
    await card.loadDetails();
    card.tabButtons.description.click();

    const description = card.tabContent.querySelector('.lm-info-card__description');
    expect(description.querySelector('strong').textContent).toBe('description');
    expect(description.querySelector('span').style.color).toBe('rgb(64, 192, 87)');
    expect(description.querySelector('span').style.backgroundImage).toBe('');
    expect(description.querySelector('img')).not.toBeNull();
    expect(description.querySelector('script')).toBeNull();
    expect(description.querySelector('a').hasAttribute('href')).toBe(false);
    expect(description.querySelector('a').hasAttribute('onclick')).toBe(false);
    expect(description.querySelector('a').getAttribute('target')).toBe('_blank');
    card.close();
  });

  it('shows the favorite state and toggles it through the metadata API', async () => {
    apiMocks.fetchLoraDetails.mockResolvedValue({
      model_name: 'Astral Portrait',
      file_name: 'astral.safetensors',
      file_path: '/models/astral.safetensors',
      favorite: false,
    });
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    const star = card.tabContent.querySelector('button.lm-info-card__favorite');
    expect(star).not.toBeNull();
    expect(star.textContent).toBe('☆');
    expect(star.getAttribute('aria-pressed')).toBe('false');

    star.click();
    await flush();

    expect(apiMocks.saveLoraFavorite).toHaveBeenCalledWith('/models/astral.safetensors', true);
    expect(card.details.favorite).toBe(true);
    expect(star.textContent).toBe('★');
    expect(star.getAttribute('aria-pressed')).toBe('true');
    card.close();
  });

  it('shows library badges from the local entry', async () => {
    apiMocks.fetchLoraDetails.mockResolvedValue({
      model_name: 'Astral Portrait',
      file_name: 'astral.safetensors',
      file_path: '/models/astral.safetensors',
      update_available: true,
      exclude: true,
      skip_metadata_refresh: true,
    });
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    const labels = [...card.tabContent.querySelectorAll('.lm-info-card__badge')]
      .map((badge) => badge.textContent);
    expect(labels).toEqual(['↑ Update available', 'Excluded', 'Metadata refresh skipped']);
    expect(card.tabContent.querySelector('.lm-info-card__badge--update')).not.toBeNull();
    card.close();
  });

  it('shows the CivitAI license icons in the overview', async () => {
    apiMocks.fetchLoraDetails.mockResolvedValue({
      model_name: 'Astral Portrait',
      file_name: 'astral.safetensors',
      file_path: '/models/astral.safetensors',
      license_flags: 0,
      use_new_license_icons: true,
      civitai: {
        trainedWords: [],
        model: {
          allowNoCredit: false,
          allowCommercialUse: [],
          allowDerivatives: false,
          allowDifferentLicense: false,
        },
      },
    });
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    expect(card.tabContent.textContent).toContain('License');
    const icons = card.tabContent.querySelectorAll('.lm-info-card__license-icon-new');
    expect(icons).toHaveLength(5);
    expect([...icons].every((icon) => icon.classList.contains('denied'))).toBe(true);
    expect(icons[0].getAttribute('aria-label')).toBe('No commercial use');
    card.close();
  });

  it('honours the legacy license icon style', async () => {
    apiMocks.fetchLoraDetails.mockResolvedValue({
      model_name: 'Astral Portrait',
      file_name: 'astral.safetensors',
      file_path: '/models/astral.safetensors',
      license_flags: 0,
      use_new_license_icons: false,
      civitai: {
        trainedWords: [],
        model: {
          allowNoCredit: false,
          allowCommercialUse: [],
          allowDerivatives: false,
          allowDifferentLicense: false,
        },
      },
    });
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    expect(card.tabContent.querySelectorAll('.lm-info-card__license-icon')).toHaveLength(7);
    expect(card.tabContent.querySelectorAll('.lm-info-card__license-icon-new')).toHaveLength(0);
    card.close();
  });

  it('omits the license section when only cached license defaults exist', async () => {
    apiMocks.fetchLoraDetails.mockResolvedValue({
      model_name: 'Astral Portrait',
      file_name: 'astral.safetensors',
      file_path: '/models/astral.safetensors',
      license_flags: 127,
      civitai: { trainedWords: [], model: { type: 'LORA' } },
    });
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    expect(card.tabContent.querySelector('.lm-info-card__license')).toBeNull();
    expect(card.tabContent.textContent).not.toContain('License');
    card.close();
  });

  it('reports errors through toast without adding a layout status line', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1 },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    expect(card.panel.body.querySelector('.lm-info-card__status')).toBeNull();
    card.setStatus('Could not save notes');
    expect(loraUtilsMock.showToast).toHaveBeenCalledWith('Could not save notes', 'error');
    card.close();
  });
});


describe('LoRA info card block weights', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    apiMocks.fetchLoraDetails.mockResolvedValue({
      model_name: 'Astral Portrait',
      base_model: 'SDXL',
      file_name: 'astral.safetensors',
      file_path: '/models/astral.safetensors',
    });
    apiMocks.fetchLoraBlockWeightSchema.mockResolvedValue({
      kind: 'unet',
      groups: ['IN', 'MID', 'OUT'],
      blocks: [
        { id: 'IN04', group: 'IN', index: 4 },
        { id: 'MID01', group: 'MID', index: 1 },
        { id: 'OUT03', group: 'OUT', index: 3 },
      ],
    });
  });

  it('edits block weights through the current widget entry', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget();
    const card = new LoraInfoCard({
      node: { id: 1, comfyClass: 'Lora Loader (LoraManager)' },
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    expect(card.tabButtons.blocks).toBeDefined();
    card.tabButtons.blocks.click();
    await flush();
    await flush();

    const enable = card.tabContent.querySelector('button[aria-label="Enable block weights"]');
    expect(enable.getAttribute('aria-checked')).toBe('false');
    enable.click();
    expect(widget.value[0].lbw.enabled).toBe(true);

    const details = card.tabContent.querySelector('.lm-info-card__lbw-individual');
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    const groupInput = card.tabContent.querySelector('input[data-block-id="IN"]');
    groupInput.value = '0.50';
    groupInput.dispatchEvent(new Event('change'));
    expect(widget.value[0].lbw.weights.IN).toBe(0.5);
    expect(card.tabContent.querySelector('.lm-info-card__lbw-individual').open).toBe(true);

    const blockInput = card.tabContent.querySelector('input[data-block-id="IN04"]');
    blockInput.value = '0.25';
    blockInput.dispatchEvent(new Event('change'));
    expect(widget.value[0].lbw.weights).toEqual({ IN: 0.5, IN04: 0.25 });
    expect(card.tabContent.querySelector('.lm-info-card__lbw-individual').open).toBe(true);
    expect(widget.callback).toHaveBeenCalledTimes(3);
    card.close();
  });

  it('does not expose block editing on stack-only nodes', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1, comfyClass: 'Lora Stacker (LoraManager)' },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();

    expect(card.tabButtons.blocks).toBeUndefined();
    expect(card.supportsBlockWeights()).toBe(false);
    card.close();
  });
});


describe('LoRA info card block-weight dragging', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    apiMocks.fetchLoraDetails.mockResolvedValue({
      model_name: 'Astral Portrait',
      base_model: 'SDXL',
      file_name: 'astral.safetensors',
      file_path: '/models/astral.safetensors',
    });
    apiMocks.fetchLoraBlockWeightSchema.mockResolvedValue({
      kind: 'unet',
      groups: ['IN', 'MID', 'OUT'],
      blocks: [{ id: 'IN04', group: 'IN', index: 4 }],
    });
  });

  it('updates a block group during drag and commits once on release', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget({
      lbw: { enabled: true, weights: { IN: 1 } },
    });
    const card = new LoraInfoCard({
      node: { id: 1, comfyClass: 'Lora Loader (LoraManager)' },
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
    }).open();
    await card.loadDetails();
    card.tabButtons.blocks.click();
    await flush();
    await flush();

    const details = card.tabContent.querySelector('.lm-info-card__lbw-individual');
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    const input = card.tabContent.querySelector('input[data-block-id="IN"]');
    const row = input.closest('.lm-info-card__lbw-weight');
    row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 100, button: 0, pointerId: 21 }));
    row.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: -100, pointerId: 21 }));

    expect(widget.value[0].lbw.weights.IN).toBe(0.8);
    expect(input.value).toBe('0.80');
    expect(widget.callback).not.toHaveBeenCalled();
    expect(widget.__dragActive).toBe(true);
    expect(row.classList.contains('is-dragging')).toBe(true);

    row.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: -100, pointerId: 21 }));

    expect(widget.callback).toHaveBeenCalledOnce();
    expect(widget.__dragActive).toBe(false);
    expect(loraUtilsMock.showToast).not.toHaveBeenCalled();
    expect(card.tabContent.querySelector('input[data-block-id="IN"]').value).toBe('0.80');
    expect(card.tabContent.querySelector('.lm-info-card__lbw-individual').open).toBe(true);
    card.close();
  });
});

describe('LoRA info card capability tabs', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('shows curve and block tabs for a promoted LoRA Loader editor', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget();
    // A promoted copy lives on a subgraph node; the loader's class lives on
    // the node it was promoted from.
    widget.__lmSourceNode = { comfyClass: 'Lora Loader (LoraManager)' };
    const card = new LoraInfoCard({
      node: { id: 9, comfyClass: undefined },
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
    });

    expect(card.supportsCurve()).toBe(true);
    expect(card.supportsBlockWeights()).toBe(true);
  });

  it('keeps block weights hidden for a promoted LoRA Stacker editor', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget();
    widget.__lmSourceNode = { comfyClass: 'Lora Stacker (LoraManager)' };
    const card = new LoraInfoCard({
      node: { id: 9, comfyClass: undefined },
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
    });

    expect(card.supportsCurve()).toBe(true);
    expect(card.supportsBlockWeights()).toBe(false);
  });

  it('still uses the node itself for a regular LoRA Loader', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1, comfyClass: 'Lora Loader (LoraManager)' },
      widget: makeWidget(),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    });

    expect(card.supportsCurve()).toBe(true);
    expect(card.supportsBlockWeights()).toBe(true);
  });

  it('drags the selected stage strength through the hook info card', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const widget = makeWidget({
      stages: { enabled: true, points: [[0, 0.0], [0.5, 1.0]] },
    });
    const card = new LoraInfoCard({
      node: { id: 1, comfyClass: 'Create Hook LoRA (LoraManager)' },
      widget,
      loraName: 'astral',
      anchorElement: makeAnchor(),
    });
    card.open();
    await card.loadDetails();
    card.setActiveTab('stages');
    const strengthRow = [...card.tabContent.querySelectorAll('.lm-curve-editor__field')]
      .find((row) => row.querySelector('.lm-curve-editor__field-label')?.textContent === 'Strength');

    strengthRow.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, button: 0, clientX: 100, pointerId: 51,
    }));
    strengthRow.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, clientX: 150, pointerId: 51,
    }));
    expect(widget.value[0].stages.points[0][1]).toBe(0.05);
    strengthRow.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true, clientX: 150, pointerId: 51,
    }));
    expect(widget.callback).toHaveBeenCalled();
    card.close();
  });

  it('shows a stage tab and no curve tab for the native hook node', async () => {
    const { LoraInfoCard } = await import(INFO_CARD_MODULE);
    const card = new LoraInfoCard({
      node: { id: 1, comfyClass: 'Create Hook LoRA (LoraManager)' },
      widget: makeWidget({
        stages: { enabled: true, points: [[0, 0.0], [0.5, 1.0]] },
      }),
      loraName: 'astral',
      anchorElement: makeAnchor(),
    });

    expect(card.supportsStages()).toBe(true);
    expect(card.supportsCurve()).toBe(false);
    card.open();
    await card.loadDetails();
    expect(card.tabButtons.stages).toBeDefined();
    expect(card.tabButtons.curve).toBeUndefined();

    card.setActiveTab('stages');
    expect(card.tabContent.querySelectorAll('.lm-curve-editor__field')).toHaveLength(2);
    expect(card.tabContent.querySelector('.lm-stage-editor__preview')).not.toBeNull();
    card.close();
  });
});
