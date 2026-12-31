import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VirtualScroller, MAX_SPACER_HEIGHT } from '../../static/js/utils/VirtualScroller.js';

function makeScroller({ containerWidth = 1400, viewportHeight = 800 } = {}) {
  const scrollContainer = document.createElement('div');
  const container = document.createElement('div');
  const grid = document.createElement('div');
  container.appendChild(grid);
  scrollContainer.appendChild(container);
  document.body.appendChild(scrollContainer);

  Object.defineProperty(container, 'clientWidth', { value: containerWidth, configurable: true });
  Object.defineProperty(scrollContainer, 'clientHeight', { value: viewportHeight, configurable: true });
  Object.defineProperty(scrollContainer, 'scrollHeight', { value: 0, configurable: true, writable: true });
  scrollContainer.scrollTop = 0;

  const scroller = new VirtualScroller({
    gridElement: grid,
    containerElement: container,
    scrollContainer,
    createItemFn: () => document.createElement('article'),
    fetchItemsFn: async () => ({ items: [], totalItems: 0, hasMore: false }),
    containerPaddingTop: 4,
    containerPaddingBottom: 4,
  });

  return { scroller, scrollContainer, grid };
}

function setTotalItems(scroller, count) {
  scroller.totalItems = count;
  scroller.updateSpacerHeight();
}

describe('VirtualScroller height cap', () => {
  let active;

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    active = [];
  });

  afterEach(() => {
    for (const scroller of active) scroller.dispose();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('keeps a 1:1 spacer for lists below the cap', () => {
    const { scroller, grid } = makeScroller();
    active.push(scroller);
    setTotalItems(scroller, 1000);

    expect(scroller.isHeightCompressed).toBe(false);
    expect(scroller.spacerHeight).toBe(scroller.logicalContentHeight);
    expect(grid.querySelector('.virtual-scroll-spacer').style.height).toBe(`${scroller.spacerHeight}px`);
    expect(scroller.getPositionOffset()).toBe(0);
  });

  it('caps the spacer for oversized lists instead of exceeding Firefox max height', () => {
    const { scroller, grid } = makeScroller();
    active.push(scroller);
    setTotalItems(scroller, 250000);

    expect(scroller.isHeightCompressed).toBe(true);
    expect(scroller.logicalContentHeight).toBeGreaterThan(MAX_SPACER_HEIGHT);
    expect(scroller.spacerHeight).toBe(MAX_SPACER_HEIGHT);
    expect(grid.querySelector('.virtual-scroll-spacer').style.height).toBe(`${MAX_SPACER_HEIGHT}px`);
    expect(MAX_SPACER_HEIGHT).toBeLessThan(17_895_697);
  });

  it('renders the first rows at the top for an oversized list', () => {
    const { scroller, grid } = makeScroller();
    active.push(scroller);
    setTotalItems(scroller, 250000);
    scroller.items = Array.from({ length: 100 }, (_, index) => ({ file_path: `file-${index}` }));

    scroller.renderItems();

    const cards = grid.querySelectorAll('.virtual-scroll-item');
    expect(cards.length).toBeGreaterThan(0);
    expect(cards[0].style.top).toBe(`${scroller.containerPaddingTop}px`);
  });

  it('maps DOM scroll to logical offset and keeps rendered rows in the spacer', () => {
    const { scroller, scrollContainer } = makeScroller();
    active.push(scroller);
    setTotalItems(scroller, 250000);

    scrollContainer.scrollHeight = MAX_SPACER_HEIGHT + 50_000;
    const rowHeight = scroller.itemHeight + scroller.rowGap;
    const lastIndex = 249999;
    const lastRow = Math.floor(lastIndex / scroller.columnsCount);

    scrollContainer.scrollTop = scrollContainer.scrollHeight - scrollContainer.clientHeight;
    const geometry = scroller.getScrollGeometry();
    expect(geometry.domScroll).toBe(scrollContainer.scrollHeight - scrollContainer.clientHeight);
    expect(geometry.logicalOffset).toBeGreaterThan(MAX_SPACER_HEIGHT);

    const last = scroller.createItemElement({ file_path: 'last' }, lastIndex);
    expect(last.style.top).toBe(
      `${scroller.containerPaddingTop + lastRow * rowHeight + geometry.domScroll - geometry.logicalOffset}px`
    );

    const top = Number.parseFloat(last.style.top);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top + scroller.itemHeight).toBeLessThanOrEqual(
      scroller.spacerHeight - scroller.containerPaddingBottom + 1e-6
    );
  });

  it('repositions already rendered rows as the compressed scroll position changes', () => {
    const { scroller, scrollContainer } = makeScroller();
    active.push(scroller);
    setTotalItems(scroller, 250000);
    scrollContainer.scrollHeight = MAX_SPACER_HEIGHT;

    const element = document.createElement('article');
    scroller.renderedItems.set(0, element);

    scrollContainer.scrollTop = 0;
    scroller.positionRenderedItems();
    const atTop = element.style.top;

    scrollContainer.scrollTop = 4_000_000;
    scroller.positionRenderedItems();
    expect(element.style.top).not.toBe(atTop);
    expect(Number.parseFloat(element.style.top)).toBeLessThan(0);
  });

  it('uses logical offsets for the visible range when compressed', () => {
    const { scroller, scrollContainer } = makeScroller();
    active.push(scroller);
    setTotalItems(scroller, 250000);
    scrollContainer.scrollHeight = MAX_SPACER_HEIGHT;

    scrollContainer.scrollTop = 0;
    expect(scroller.getVisibleRange().start).toBe(0);

    scrollContainer.scrollTop = MAX_SPACER_HEIGHT - scroller.scrollContainer.clientHeight;
    const geometry = scroller.getScrollGeometry();
    const expectedStartRow = Math.max(
      0,
      Math.floor(geometry.logicalOffset / (scroller.itemHeight + scroller.rowGap)) - scroller.overscan
    );
    expect(scroller.getVisibleRange().start).toBe(expectedStartRow * scroller.columnsCount);
  });
});
