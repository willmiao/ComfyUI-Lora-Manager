import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { app } from '../../../scripts/app.js';
import {
  getCanvasScale,
  getUiScale,
  isAppMode,
} from '../../../web/comfyui/ui_mode.js';

function installGraphContainer(display) {
  const container = document.createElement('div');
  container.id = 'graph-canvas-container';
  container.className = 'graph-canvas-container isolate';
  if (display !== undefined) container.style.display = display;
  const nodeLayer = document.createElement('div');
  nodeLayer.id = 'node-layer';
  const canvas = document.createElement('canvas');
  canvas.id = 'graph-canvas';
  nodeLayer.appendChild(canvas);
  container.appendChild(nodeLayer);
  document.body.appendChild(container);
  return container;
}

describe('App mode detection', () => {
  const originalScale = app.canvas.ds.scale;

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    app.canvas.ds.scale = originalScale;
    document.body.innerHTML = '';
  });

  it('is off when ComfyUI has no graph container (plain page/test host)', () => {
    expect(isAppMode()).toBe(false);
  });

  it('is off while the graph canvas is visible', () => {
    installGraphContainer();
    expect(isAppMode()).toBe(false);
  });

  it('is on when the frontend hides the graph canvas container', () => {
    installGraphContainer('none');
    expect(isAppMode()).toBe(true);
  });

  it('is on when a stylesheet hides the graph canvas container', () => {
    const style = document.createElement('style');
    style.textContent = '.graph-canvas-container { display: none; }';
    document.head.appendChild(style);
    installGraphContainer();
    expect(isAppMode()).toBe(true);
    style.remove();
  });

  it('uses a flat scale for widgets re-hosted in the App panel', () => {
    app.canvas.ds.scale = 0.4;
    installGraphContainer('none');
    expect(getCanvasScale()).toBe(1);
    expect(getUiScale()).toBe(1);
  });

  it('keeps canvas zoom and the UI clamp in graph mode', () => {
    installGraphContainer();
    app.canvas.ds.scale = 0.4;
    expect(getCanvasScale()).toBe(0.4);
    expect(getUiScale()).toBe(0.85);

    app.canvas.ds.scale = 1.2;
    expect(getCanvasScale()).toBe(1.2);
    expect(getUiScale()).toBe(1.2);
  });

  it('falls back when the canvas zoom is missing or invalid', () => {
    installGraphContainer();
    app.canvas.ds.scale = Number.NaN;
    expect(getCanvasScale()).toBe(1);
    expect(getCanvasScale(0.9)).toBe(0.9);
  });
});
