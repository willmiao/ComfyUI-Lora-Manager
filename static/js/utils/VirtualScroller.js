import { state, getCurrentPageState } from '../state/index.js';
import { showToast } from './uiHelpers.js';

// Firefox ignores CSS heights above 17,895,697px and Chromium caps layout
// heights around 33.5M px. Keep the spacer well below both limits and map the
// scroll range proportionally to the real content height when the list needs
// more room than that (large libraries with hundreds of thousands of models).
export const MAX_SPACER_HEIGHT = 16_000_000;

export class VirtualScroller {
    constructor(options) {
        // Configuration
        this.gridElement = options.gridElement;
        this.createItemFn = options.createItemFn;
        this.fetchItemsFn = options.fetchItemsFn;
        this.overscan = options.overscan || 5; // Extra items to render above/below viewport
        this.containerElement = options.containerElement || this.gridElement.parentElement;
        this.scrollContainer = options.scrollContainer || this.containerElement;
        this.batchSize = options.batchSize || 50;
        this.pageSize = options.pageSize || 100;
        this.itemAspectRatio = 896 / 1152; // Aspect ratio of cards
        this.rowGap = options.rowGap || 20; // Add vertical gap between rows (default 20px)

        // Add container padding properties
        this.containerPaddingTop = options.containerPaddingTop || 4; // Default top padding from CSS
        this.containerPaddingBottom = options.containerPaddingBottom || 4; // Default bottom padding from CSS
        this.maxSpacerHeight = options.maxSpacerHeight || MAX_SPACER_HEIGHT;
        this.logicalContentHeight = 0;
        this.spacerHeight = 0;
        this.isHeightCompressed = false;

        // Add data windowing enable/disable flag
        this.enableDataWindowing = options.enableDataWindowing !== undefined ? options.enableDataWindowing : false;

        // State
        this.items = []; // All items metadata
        this.renderedItems = new Map(); // Map of rendered DOM elements by index
        this.totalItems = 0;
        this.isLoading = false;
        this.hasMore = true;
        this.lastScrollTop = 0;
        this.scrollDirection = 'down';
        this.lastRenderRange = { start: 0, end: 0 };
        this.pendingScroll = null;
        this.resizeObserver = null;

        // Data windowing parameters
        this.windowSize = options.windowSize || 2000; // ±1000 items from current view
        this.windowPadding = options.windowPadding || 500; // Buffer before loading more
        this.dataWindow = { start: 0, end: 0 }; // Current data window indices
        this.absoluteWindowStart = 0; // Start index in absolute terms
        this.fetchingWindow = false; // Flag to track window fetching state

        // Responsive layout state
        this.itemWidth = 0;
        this.itemHeight = 0;
        this.columnsCount = 0;
        this.gridPadding = 12; // Gap between cards
        this.columnGap = 12; // Horizontal gap

        // Add loading timeout state
        this.loadingTimeout = null;
        this.loadingTimeoutDuration = options.loadingTimeoutDuration || 15000; // 15 seconds default

        // Initialize
        this.initializeContainer();
        this.setupEventListeners();
        this.calculateLayout();
    }

    initializeContainer() {
        // Add virtual scroll class to grid
        this.gridElement.classList.add('virtual-scroll');

        // Set the container to have relative positioning
        if (getComputedStyle(this.containerElement).position === 'static') {
            this.containerElement.style.position = 'relative';
        }

        // Create a spacer element with the total height
        this.spacerElement = document.createElement('div');
        this.spacerElement.className = 'virtual-scroll-spacer';
        this.spacerElement.style.width = '100%';
        this.spacerElement.style.height = '0px'; // Will be updated as items are loaded
        this.spacerElement.style.pointerEvents = 'none';

        // The grid will be used for the actual visible items
        this.gridElement.style.position = 'relative';
        this.gridElement.style.minHeight = '0';

        // Apply padding directly to ensure consistency
        this.gridElement.style.paddingTop = `${this.containerPaddingTop}px`;
        this.gridElement.style.paddingBottom = `${this.containerPaddingBottom}px`;

        // Place the spacer inside the grid container
        this.gridElement.appendChild(this.spacerElement);
    }

    calculateLayout() {
        const pageState = getCurrentPageState();
        if (pageState.duplicatesMode) {
            return false
        }

        // Get container width and style information
        const containerWidth = this.containerElement.clientWidth;
        const containerStyle = getComputedStyle(this.containerElement);
        const paddingLeft = parseInt(containerStyle.paddingLeft, 10) || 0;
        const paddingRight = parseInt(containerStyle.paddingRight, 10) || 0;

        // Calculate available content width (excluding padding)
        const availableContentWidth = containerWidth - paddingLeft - paddingRight;

        // Get display density setting
        const displayDensity = state.global.settings?.display_density || 'default';

        // Base gap between cards
        const baseGap = 12;
        this.columnGap = baseGap;

        // Define minimum card width based on density setting to ensure usability
        // Cards smaller than this become hard to interact with and view
        const minCardWidths = {
            'default': 240,  // Default: comfortable minimum
            'medium': 200,   // Medium: slightly smaller
            'compact': 170   // Compact: smallest usable size
        };
        const minCardWidth = minCardWidths[displayDensity] || 240;

        // Calculate maximum possible columns that fit in available width
        // Formula: maxColumns = floor((availableWidth + gap) / (minCardWidth + gap))
        const maxPossibleColumns = Math.floor((availableContentWidth + this.columnGap) / (minCardWidth + this.columnGap));

        // Ensure at least 1 column
        const maxColumns = Math.max(1, maxPossibleColumns);

        // Define preferred maximum columns based on display density and screen size
        // These are upper limits to prevent too many columns on ultra-wide screens
        let preferredMaxColumns;
        if (window.innerWidth >= 3000) { // 4K
            if (displayDensity === 'default') {
                preferredMaxColumns = 8;
            } else if (displayDensity === 'medium') {
                preferredMaxColumns = 10;
            } else { // compact
                preferredMaxColumns = 12;
            }
        } else if (window.innerWidth >= 2150) { // 2K/1440p
            if (displayDensity === 'default') {
                preferredMaxColumns = 6;
            } else if (displayDensity === 'medium') {
                preferredMaxColumns = 8;
            } else { // compact
                preferredMaxColumns = 10;
            }
        } else { // 1080p and smaller
            if (displayDensity === 'default') {
                preferredMaxColumns = 5;
            } else if (displayDensity === 'medium') {
                preferredMaxColumns = 6;
            } else { // compact
                preferredMaxColumns = 8;
            }
        }

        // Use the smaller of: max columns that fit, or preferred max
        // This ensures cards are never smaller than minCardWidth
        this.columnsCount = Math.min(maxColumns, preferredMaxColumns);

        // Calculate card width to perfectly fill available space
        // Formula: (availableWidth - totalGap) / columns
        const totalGap = (this.columnsCount - 1) * this.columnGap;
        this.itemWidth = (availableContentWidth - totalGap) / this.columnsCount;

        // Calculate height based on aspect ratio (896/1152)
        this.itemHeight = this.itemWidth / this.itemAspectRatio;

        // Edge-to-edge layout: no offset, grid fills container
        this.leftOffset = 0;
        const actualGridWidth = this.itemWidth * this.columnsCount + totalGap;

        // Update grid element to fill available width
        this.gridElement.style.maxWidth = `${actualGridWidth}px`;
        this.gridElement.style.width = `${actualGridWidth}px`;

        // Add or remove density classes for style adjustments
        this.gridElement.classList.remove('default-density', 'medium-density', 'compact-density');
        this.gridElement.classList.add(`${displayDensity}-density`);

        // Update spacer height
        this.updateSpacerHeight();

        // Re-render with new layout
        this.clearRenderedItems();
        this.scheduleRender();

        return true;
    }

    setupEventListeners() {
        // Debounced scroll handler
        this.scrollHandler = this.debounce(() => this.handleScroll(), 10);
        this.scrollContainer.addEventListener('scroll', this.scrollHandler);
        // Compressed heights need row positions updated on every scroll frame
        // instead of waiting for the debounced render pass.
        this.scrollPositionHandler = () => this.positionRenderedItems();
        this.scrollContainer.addEventListener('scroll', this.scrollPositionHandler, { passive: true });

        // Window resize handler for layout recalculation
        this.resizeHandler = this.debounce(() => {
            this.calculateLayout();
        }, 150);

        window.addEventListener('resize', this.resizeHandler);

        // Use ResizeObserver for more accurate container size detection
        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(this.debounce(() => {
                this.calculateLayout();
            }, 150));

            this.resizeObserver.observe(this.containerElement);
        }
    }

    async initialize() {
        try {
            await this.loadInitialBatch();
            this.scheduleRender();
        } catch (err) {
            console.error('Failed to initialize virtual scroller:', err);
            showToast('toast.virtual.loadFailed', {}, 'error');
        }
    }

    async loadInitialBatch() {
        const pageState = getCurrentPageState();
        if (this.isLoading) return;

        this.isLoading = true;
        this.setLoadingTimeout(); // Add loading timeout safety

        try {
            const { items, totalItems, hasMore } = await this.fetchItemsFn(1, this.pageSize);

            // Initialize the data window with the first batch of items
            this.items = items || [];
            this.totalItems = totalItems || 0;
            this.hasMore = hasMore;
            this.dataWindow = { start: 0, end: this.items.length };
            this.absoluteWindowStart = 0;

            // Update the spacer height based on the total number of items
            this.updateSpacerHeight();

            // Check if there are no items and show placeholder if needed
            if (this.items.length === 0) {
                this.showNoItemsPlaceholder();
            } else {
                this.removeNoItemsPlaceholder();
            }

            // Reset page state to sync with our virtual scroller
            pageState.currentPage = 2; // Next page to load would be 2
            pageState.hasMore = this.hasMore;
            pageState.isLoading = false;

            return { items, totalItems, hasMore };
        } catch (err) {
            console.error('Failed to load initial batch:', err);
            this.showNoItemsPlaceholder('Failed to load items. Please try refreshing the page.');
            throw err;
        } finally {
            this.isLoading = false;
            this.clearLoadingTimeout(); // Clear the timeout
        }
    }

    async loadMoreItems() {
        const pageState = getCurrentPageState();
        if (this.isLoading || !this.hasMore) return;

        this.isLoading = true;
        pageState.isLoading = true;
        this.setLoadingTimeout(); // Add loading timeout safety

        try {
            console.log('Loading more items, page:', pageState.currentPage);
            const { items, hasMore } = await this.fetchItemsFn(pageState.currentPage, this.pageSize);

            if (items && items.length > 0) {
                this.items = [...this.items, ...items];
                this.hasMore = hasMore;
                pageState.hasMore = hasMore;

                // Update page for next request
                pageState.currentPage++;

                // Update the spacer height
                this.updateSpacerHeight();

                // Render the newly loaded items if they're in view
                this.scheduleRender();

                console.log(`Loaded ${items.length} more items, total now: ${this.items.length}`);
            } else {
                this.hasMore = false;
                pageState.hasMore = false;
                console.log('No more items to load');
            }

            return items;
        } catch (err) {
            console.error('Failed to load more items:', err);
            showToast('toast.virtual.loadMoreFailed', {}, 'error');
        } finally {
            this.isLoading = false;
            pageState.isLoading = false;
            this.clearLoadingTimeout(); // Clear the timeout
        }
    }

    // Add new methods for loading timeout
    setLoadingTimeout() {
        // Clear any existing timeout first
        this.clearLoadingTimeout();

        // Set a new timeout to prevent loading state from getting stuck
        this.loadingTimeout = setTimeout(() => {
            if (this.isLoading) {
                console.warn('Loading timeout occurred. Resetting loading state.');
                this.isLoading = false;
                const pageState = getCurrentPageState();
                pageState.isLoading = false;
            }
        }, this.loadingTimeoutDuration);
    }

    clearLoadingTimeout() {
        if (this.loadingTimeout) {
            clearTimeout(this.loadingTimeout);
            this.loadingTimeout = null;
        }
    }

    updateSpacerHeight() {
        if (this.columnsCount === 0) return;

        // Calculate total rows needed based on total items and columns
        const totalRows = Math.ceil(this.totalItems / this.columnsCount);
        let logicalHeight = 0;
        if (totalRows > 0) {
            // Add row gaps to the total height calculation
            const totalHeight = totalRows * this.itemHeight + (totalRows - 1) * this.rowGap;
            // Include container padding in the total height
            logicalHeight = totalHeight + this.containerPaddingTop + this.containerPaddingBottom;
        }

        this.logicalContentHeight = logicalHeight;
        this.isHeightCompressed = logicalHeight > this.maxSpacerHeight;
        this.spacerHeight = Math.min(logicalHeight, this.maxSpacerHeight);

        // Update spacer height to represent all items
        this.spacerElement.style.height = `${this.spacerHeight}px`;
    }

    /**
     * Translate the scroll container's DOM position into logical content
     * coordinates. Uncompressed lists stay 1:1; oversized lists keep the
     * spacer below the browser height limit and move proportionally.
     */
    getScrollGeometry() {
        const viewportHeight = Math.max(1, this.scrollContainer.clientHeight || 0);
        const scrollTop = Math.max(0, this.scrollContainer.scrollTop || 0);
        const logicalHeight = this.logicalContentHeight || 0;

        if (!this.isHeightCompressed) {
            return {
                domScroll: scrollTop,
                logicalOffset: scrollTop,
                viewportHeight,
                logicalHeight,
            };
        }

        const maxDomScroll = Math.max(1, (this.scrollContainer.scrollHeight || 0) - viewportHeight);
        const domScroll = Math.min(scrollTop, maxDomScroll);
        // The scroll container can have content above/below the grid (sticky
        // controls, footer padding). Map the full DOM range so the last row
        // still lands at the bottom of the viewport.
        const baseMaxDomScroll = Math.max(1, this.spacerHeight - viewportHeight);
        const trailingPx = Math.max(0, maxDomScroll - baseMaxDomScroll);
        const maxLogicalOffset = Math.max(0, logicalHeight - viewportHeight) + trailingPx;
        const logicalOffset = maxDomScroll > 0
            ? Math.min(1, domScroll / maxDomScroll) * maxLogicalOffset
            : 0;

        return {
            domScroll,
            logicalOffset,
            viewportHeight,
            logicalHeight,
        };
    }

    /**
     * Offset applied to a row's logical top while the spacer is compressed.
     * Keeps rendered rows under the current viewport as the DOM scroll moves.
     */
    getPositionOffset() {
        if (!this.isHeightCompressed) return 0;
        const { domScroll, logicalOffset } = this.getScrollGeometry();
        return domScroll - logicalOffset;
    }

    positionRenderedItems() {
        if (!this.isHeightCompressed || this.columnsCount === 0) return;
        const offset = this.getPositionOffset();
        const rowHeight = this.itemHeight + this.rowGap;
        for (const [index, element] of this.renderedItems.entries()) {
            const row = Math.floor(index / this.columnsCount);
            element.style.top = `${this.containerPaddingTop + row * rowHeight + offset}px`;
        }
    }

    getVisibleRange() {
        const { logicalOffset, viewportHeight } = this.getScrollGeometry();

        // Calculate the visible row range, accounting for row gaps
        const rowHeight = this.itemHeight + this.rowGap;
        const totalRows = Math.ceil(this.totalItems / this.columnsCount);
        const rawStartRow = Math.floor(logicalOffset / rowHeight);
        // Proportional mapping can overshoot the last row by a few pixels of
        // trailing page content; clamp only that mode so ordinary lists keep
        // the exact previous range behavior.
        const startRow = this.isHeightCompressed
            ? Math.min(Math.max(0, totalRows - 1), rawStartRow)
            : rawStartRow;
        const endRow = Math.ceil((logicalOffset + viewportHeight) / rowHeight);

        // Add overscan for smoother scrolling
        const overscanRows = this.overscan;
        const firstRow = Math.max(0, startRow - overscanRows);
        const lastRow = Math.min(Math.ceil(this.totalItems / this.columnsCount), endRow + overscanRows);

        // Calculate item indices
        const firstIndex = firstRow * this.columnsCount;
        const lastIndex = Math.min(this.totalItems, lastRow * this.columnsCount);

        return { start: firstIndex, end: lastIndex };
    }

    // Update the scheduleRender method to check for disabled state
    scheduleRender() {
        if (this.disabled || this.renderScheduled) return;

        this.renderScheduled = true;
        requestAnimationFrame(() => {
            this.renderItems();
            this.renderScheduled = false;
        });
    }

    // Update the renderItems method to check for disabled state
    renderItems() {
        if (this.disabled || this.items.length === 0 || this.columnsCount === 0) return;

        const { start, end } = this.getVisibleRange();

        // Check if render range has significantly changed
        const isSameRange =
            start >= this.lastRenderRange.start &&
            end <= this.lastRenderRange.end &&
            Math.abs(start - this.lastRenderRange.start) < 10;

        if (isSameRange) {
            this.positionRenderedItems();
            return;
        }

        this.lastRenderRange = { start, end };

        // Determine which items need to be added and removed
        const currentIndices = new Set();
        for (let i = start; i < end && i < this.items.length; i++) {
            currentIndices.add(i);
        }

        // Remove items that are no longer visible
        for (const [index, element] of this.renderedItems.entries()) {
            if (!currentIndices.has(index)) {
                element.remove();
                this.renderedItems.delete(index);
            }
        }

        // Use DocumentFragment for batch DOM operations
        const fragment = document.createDocumentFragment();

        // Add new visible items to the fragment
        for (let i = start; i < end && i < this.items.length; i++) {
            if (!this.renderedItems.has(i)) {
                const item = this.items[i];
                const element = this.createItemElement(item, i);
                fragment.appendChild(element);
                this.renderedItems.set(i, element);
            }
        }

        // Add the fragment to the grid (single DOM operation)
        if (fragment.childNodes.length > 0) {
            this.gridElement.appendChild(fragment);
        }

        this.positionRenderedItems();

        // If we're close to the end and have more items to load, fetch them
        if (end > this.items.length - (this.columnsCount * 2) && this.hasMore && !this.isLoading) {
            this.loadMoreItems();
        }

        // Check if we need to slide the data window
        this.slideDataWindow();
    }

    clearRenderedItems() {
        this.renderedItems.forEach(element => element.remove());
        this.renderedItems.clear();
        this.lastRenderRange = { start: 0, end: 0 };
    }

    refreshWithData(items, totalItems, hasMore) {
        this.items = items || [];
        this.totalItems = totalItems || 0;
        this.hasMore = hasMore;
        this.updateSpacerHeight();

        // Check if there are no items and show placeholder if needed
        if (this.items.length === 0) {
            this.showNoItemsPlaceholder();
        } else {
            this.removeNoItemsPlaceholder();
        }

        // Clear all rendered items and redraw
        this.clearRenderedItems();
        this.scheduleRender();
    }

    createItemElement(item, index) {
        // Create the DOM element
        const element = this.createItemFn(item);

        // Add virtual scroll item class
        element.classList.add('virtual-scroll-item');

        // Calculate the position
        const row = Math.floor(index / this.columnsCount);
        const col = index % this.columnsCount;

        // Calculate precise positions with row gap included
        // Add the top padding to account for container padding
        const topPos = this.containerPaddingTop + (row * (this.itemHeight + this.rowGap)) + this.getPositionOffset();

        // Position correctly with leftOffset (no need to add padding as absolute
        // positioning is already relative to the padding edge of the container)
        const leftPos = this.leftOffset + (col * (this.itemWidth + this.columnGap));

        // Position the element with absolute positioning
        element.style.position = 'absolute';
        element.style.left = `${leftPos}px`;
        element.style.top = `${topPos}px`;
        element.style.width = `${this.itemWidth}px`;
        element.style.height = `${this.itemHeight}px`;

        // Remove max-width/min-width constraints from the model-card to allow
        // dynamic sizing. The card is either the item element itself (e.g.
        // RecipeCard returns the .model-card root) or a descendant (ModelCard).
        // Without this, the CSS min-width of 200px forces compact-density cards
        // wider than their allocated column, and the last column gets clipped
        // by the grid's overflow-x: hidden.
        const modelCard = element.classList.contains('model-card')
            ? element
            : element.querySelector('.model-card');
        if (modelCard) {
            modelCard.style.maxWidth = 'none';
            modelCard.style.minWidth = '0';
        }

        // Scroll recycling rebuilds cards from scratch, dropping `.selected`
        // even though the filepath is still selected in state.
        if (state.bulkMode && modelCard && state.selectedModels.has(modelCard.dataset.filepath)) {
            modelCard.classList.add('selected');
        }

        return element;
    }

    handleScroll() {
        // Determine scroll direction
        const scrollTop = this.scrollContainer.scrollTop;
        this.scrollDirection = scrollTop > this.lastScrollTop ? 'down' : 'up';
        this.lastScrollTop = scrollTop;

        // Handle large jumps in scroll position - check if we need to fetch a new window
        const { scrollHeight } = this.scrollContainer;
        const geometry = this.getScrollGeometry();
        const scrollRatio = this.isHeightCompressed && geometry.logicalHeight > 0
            ? geometry.logicalOffset / geometry.logicalHeight
            : scrollTop / scrollHeight;

        // Only perform data windowing if the feature is enabled
        if (this.enableDataWindowing && this.totalItems > this.windowSize) {
            const estimatedIndex = Math.floor(scrollRatio * this.totalItems);
            const currentWindowStart = this.absoluteWindowStart;
            const currentWindowEnd = currentWindowStart + this.items.length;

            // If the estimated position is outside our current window by a significant amount
            if (estimatedIndex < currentWindowStart || estimatedIndex > currentWindowEnd) {
                // Fetch a new data window centered on the estimated position
                this.fetchDataWindow(Math.max(0, estimatedIndex - Math.floor(this.windowSize / 2)));
                return; // Skip normal rendering until new data is loaded
            }
        }

        // Render visible items
        this.scheduleRender();

        // If we're near the bottom and have more items, load them. Compressed
        // lists measure the remaining logical distance, since the DOM height
        // is capped below the real content height.
        let remainingScroll;
        let scrollThreshold;
        if (this.isHeightCompressed) {
            const rowHeight = this.itemHeight + this.rowGap;
            remainingScroll = Math.max(
                0,
                geometry.logicalHeight - (geometry.logicalOffset + geometry.viewportHeight)
            );
            scrollThreshold = Math.min(geometry.logicalHeight * 0.2, rowHeight * 2);
        } else {
            const { clientHeight } = this.scrollContainer;
            const scrollBottom = scrollTop + clientHeight;
            remainingScroll = scrollHeight - scrollBottom;
            scrollThreshold = Math.min(
                // Either trigger when within 20% of the total height from bottom
                scrollHeight * 0.2,
                // Or when within 2 rows of content from the bottom, whichever is larger
                (this.itemHeight + this.rowGap) * 2
            );
        }

        const shouldLoadMore = remainingScroll <= scrollThreshold;

        if (shouldLoadMore && this.hasMore && !this.isLoading) {
            this.loadMoreItems();
        }
    }

    // Method to fetch data for a specific window position
    async fetchDataWindow(targetIndex) {
        // Skip if data windowing is disabled or already fetching
        if (!this.enableDataWindowing || this.fetchingWindow) return;

        this.fetchingWindow = true;

        try {
            // Calculate which page we need to fetch based on target index
            const targetPage = Math.floor(targetIndex / this.pageSize) + 1;
            console.log(`Fetching data window for index ${targetIndex}, page ${targetPage}`);

            const { items, totalItems, hasMore } = await this.fetchItemsFn(targetPage, this.pageSize);

            if (items && items.length > 0) {
                // Calculate new absolute window start
                this.absoluteWindowStart = (targetPage - 1) * this.pageSize;

                // Replace the entire data window with new items
                this.items = items;
                this.dataWindow = {
                    start: 0,
                    end: items.length
                };

                this.totalItems = totalItems || 0;
                this.hasMore = hasMore;

                // Update the current page for future fetches
                const pageState = getCurrentPageState();
                pageState.currentPage = targetPage + 1;
                pageState.hasMore = hasMore;

                // Update the spacer height and clear current rendered items
                this.updateSpacerHeight();
                this.clearRenderedItems();
                this.scheduleRender();

                console.log(`Loaded ${items.length} items for window at absolute index ${this.absoluteWindowStart}`);
            }
        } catch (err) {
            console.error('Failed to fetch data window:', err);
            showToast('toast.virtual.loadPositionFailed', {}, 'error');
        } finally {
            this.fetchingWindow = false;
        }
    }

    // Method to slide the data window if we're approaching its edges
    async slideDataWindow() {
        // Skip if data windowing is disabled
        if (!this.enableDataWindowing) return;

        const { start, end } = this.getVisibleRange();
        const windowStart = this.dataWindow.start;
        const windowEnd = this.dataWindow.end;
        const absoluteIndex = this.absoluteWindowStart + windowStart;

        // Calculate the midpoint of the visible range
        const visibleMidpoint = Math.floor((start + end) / 2);
        const absoluteMidpoint = this.absoluteWindowStart + visibleMidpoint;

        // Check if we're too close to the window edges
        const closeToStart = start - windowStart < this.windowPadding;
        const closeToEnd = windowEnd - end < this.windowPadding;

        // If we're close to either edge and have total items > window size
        if ((closeToStart || closeToEnd) && this.totalItems > this.windowSize) {
            // Calculate a new target index centered around the current viewport
            const halfWindow = Math.floor(this.windowSize / 2);
            const targetIndex = Math.max(0, absoluteMidpoint - halfWindow);

            // Don't fetch a new window if we're already showing items near the beginning
            if (targetIndex === 0 && this.absoluteWindowStart === 0) {
                return;
            }

            // Don't fetch if we're showing the end of the list and are near the end
            if (this.absoluteWindowStart + this.items.length >= this.totalItems &&
                this.totalItems - end < halfWindow) {
                return;
            }

            // Fetch the new data window
            await this.fetchDataWindow(targetIndex);
        }
    }

    reset() {
        // Remove all rendered items
        this.clearRenderedItems();

        // Reset state
        this.items = [];
        this.totalItems = 0;
        this.hasMore = true;

        // Reset spacer height
        this.spacerElement.style.height = '0px';
        this.logicalContentHeight = 0;
        this.spacerHeight = 0;
        this.isHeightCompressed = false;

        // Remove any placeholder
        this.removeNoItemsPlaceholder();

        // Schedule a re-render
        this.scheduleRender();
    }

    dispose() {
        // Remove event listeners
        this.scrollContainer.removeEventListener('scroll', this.scrollHandler);
        this.scrollContainer.removeEventListener('scroll', this.scrollPositionHandler);
        window.removeEventListener('resize', this.resizeHandler);

        // Clean up the resize observer if present
        if (this.resizeObserver) {
            this.resizeObserver.disconnect();
        }

        // Remove any active grid loading overlay
        this.hideGridLoading();

        // Remove rendered elements
        this.clearRenderedItems();

        // Remove spacer
        this.spacerElement.remove();

        // Remove virtual scroll class
        this.gridElement.classList.remove('virtual-scroll');

        // Clear any pending timeout
        this.clearLoadingTimeout();
    }

    // Add methods to handle placeholder display
    showNoItemsPlaceholder(message) {
        // Remove any existing placeholder first
        this.removeNoItemsPlaceholder();

        // Create placeholder message
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder-message';

        // Determine appropriate message based on page type
        let placeholderText = '';

        if (message) {
            placeholderText = message;
        } else {
            const pageType = state.currentPageType;

            if (pageType === 'recipes') {
                if (String(getCurrentPageState().sortBy).startsWith('opened')) {
                    placeholderText = `
                        <p>No recently opened recipes</p>
                        <p>Recipes you open will appear here.</p>
                    `;
                } else {
                    placeholderText = `
                        <p>No recipes found</p>
                        <p>Add recipe images to your recipes folder to see them here.</p>
                    `;
                }
            } else if (pageType === 'loras') {
                placeholderText = `
                    <p>No LoRAs found</p>
                    <p>Add LoRAs to your models folder to see them here.</p>
                `;
            } else if (pageType === 'checkpoints') {
                placeholderText = `
                    <p>No checkpoints found</p>
                    <p>Add checkpoints to your models folder to see them here.</p>
                `;
            } else {
                placeholderText = `
                    <p>No items found</p>
                    <p>Try adjusting your search filters or add more content.</p>
                `;
            }
        }

        placeholder.innerHTML = placeholderText;
        placeholder.id = 'virtualScrollPlaceholder';

        // Append placeholder to the grid
        this.gridElement.appendChild(placeholder);
    }

    removeNoItemsPlaceholder() {
        const placeholder = document.getElementById('virtualScrollPlaceholder');
        if (placeholder) {
            placeholder.remove();
        }
    }

    // Utility method for debouncing
    debounce(func, wait) {
        let timeout;
        return function (...args) {
            const context = this;
            clearTimeout(timeout);
            timeout = setTimeout(() => func.apply(context, args), wait);
        };
    }

    // Add disable method to stop rendering and events
    disable() {
        // Detach scroll event listener
        this.scrollContainer.removeEventListener('scroll', this.scrollHandler);

        // Clear all rendered items from the DOM
        this.clearRenderedItems();

        // Hide the spacer element
        if (this.spacerElement) {
            this.spacerElement.style.display = 'none';
        }

        // Flag as disabled
        this.disabled = true;

        console.log('Virtual scroller disabled');
    }

    // Add enable method to resume rendering and events
    enable() {
        if (!this.disabled) return;

        // Reattach scroll event listener
        this.scrollContainer.addEventListener('scroll', this.scrollHandler);

        // Check if spacer element exists in the DOM, if not, recreate it
        if (!this.spacerElement || !this.gridElement.contains(this.spacerElement)) {
            console.log('Spacer element not found in DOM, recreating it');

            // Create a new spacer element
            this.spacerElement = document.createElement('div');
            this.spacerElement.className = 'virtual-scroll-spacer';
            this.spacerElement.style.width = '100%';
            this.spacerElement.style.height = '0px';
            this.spacerElement.style.pointerEvents = 'none';

            // Append it to the grid
            this.gridElement.appendChild(this.spacerElement);

            // Update the spacer height
            this.updateSpacerHeight();
        } else {
            // Show the spacer element if it exists
            this.spacerElement.style.display = 'block';
        }

        // Flag as enabled
        this.disabled = false;

        // Re-render items
        this.scheduleRender();

        console.log('Virtual scroller enabled');
    }

    // Helper function for deep merging objects - only updates existing keys in target
    deepMerge(target, source) {
        if (!source || !target) return target;

        // Initialize result with a copy of target
        const result = { ...target };

        if (!source) return result;

        // Iterate over all keys in the source object
        Object.keys(source).forEach(key => {
            const targetValue = target[key];
            const sourceValue = source[key];

            // If both values are non-null objects and not arrays, merge recursively
            if (
                targetValue !== null &&
                typeof targetValue === 'object' &&
                !Array.isArray(targetValue) &&
                sourceValue !== null &&
                typeof sourceValue === 'object' &&
                !Array.isArray(sourceValue)
            ) {
                result[key] = this.deepMerge(targetValue || {}, sourceValue);
            } else {
                // Otherwise update with source value (includes primitives, arrays, and new keys)
                result[key] = sourceValue;
            }
        });

        return result;
    }

    updateSingleItem(filePath, updatedItem) {
        if (!filePath || !updatedItem) {
            console.error('Invalid parameters for updateSingleItem');
            return false;
        }

        // Find the index of the item with the matching file_path
        const index = this.items.findIndex(item => item.file_path === filePath);
        if (index === -1) {
            console.warn(`Item with file path ${filePath} not found in virtual scroller data`);
            return false;
        }

        // Update the item data using deep merge
        this.items[index] = this.deepMerge(this.items[index], updatedItem);

        // If the item is currently rendered, update its DOM representation
        if (this.renderedItems.has(index)) {
            const element = this.renderedItems.get(index);

            // Remove the old element
            element.remove();
            this.renderedItems.delete(index);

            // Create and render the updated element
            const updatedElement = this.createItemElement(this.items[index], index);

            // Add update indicator visual effects
            updatedElement.classList.add('updated');

            // Add temporary update tag
            const updateIndicator = document.createElement('div');
            updateIndicator.className = 'update-indicator';
            updateIndicator.textContent = 'Updated';
            updatedElement.querySelector('.card-preview').appendChild(updateIndicator);

            // Automatically remove the updated class after animation completes
            setTimeout(() => {
                updatedElement.classList.remove('updated');
            }, 1500);

            // Automatically remove the indicator after animation completes
            setTimeout(() => {
                if (updateIndicator && updateIndicator.parentNode) {
                    updateIndicator.remove();
                }
            }, 2000);

            this.renderedItems.set(index, updatedElement);
            this.gridElement.appendChild(updatedElement);
        }

        return true;
    }

    // New method to remove an item by file path
    removeItemByFilePath(filePath) {
        if (!filePath || this.disabled || this.items.length === 0) return false;

        // Find the index of the item with the matching file path
        const index = this.items.findIndex(item => item.file_path === filePath);

        if (index === -1) {
            console.warn(`Item with file path ${filePath} not found in virtual scroller data`);
            return false;
        }

        // Remove the item from the data array
        this.items.splice(index, 1);

        // Decrement total count
        this.totalItems = Math.max(0, this.totalItems - 1);

        // Remove the item from rendered items if it exists
        if (this.renderedItems.has(index)) {
            this.renderedItems.get(index).remove();
            this.renderedItems.delete(index);
        }

        // Shift all rendered items with higher indices down by 1
        const indicesToUpdate = [];

        // Collect all indices that need to be updated
        for (const [idx, element] of this.renderedItems.entries()) {
            if (idx > index) {
                indicesToUpdate.push(idx);
            }
        }

        // Update the elements and map entries
        for (const idx of indicesToUpdate) {
            const element = this.renderedItems.get(idx);
            this.renderedItems.delete(idx);
            // The item is now at the previous index
            this.renderedItems.set(idx - 1, element);
        }

        // Update the spacer height to reflect the new total
        this.updateSpacerHeight();

        // Re-render to ensure proper layout
        this.clearRenderedItems();
        this.scheduleRender();

        console.log(`Removed item with file path ${filePath} from virtual scroller data`);
        return true;
    }

    /**
     * Remove multiple items by their file paths.
     * More efficient than calling removeItemByFilePath individually.
     * @param {string[]} filePaths - Array of file paths to remove
     * @returns {boolean} - True if any items were removed
     */
    removeMultipleItemsByFilePath(filePaths) {
        if (!Array.isArray(filePaths) || filePaths.length === 0 || this.items.length === 0) return false;

        // Build a set for fast lookup
        const pathsToRemove = new Set(filePaths);
        const originalLength = this.items.length;

        // Filter out removed items; keep those not in the set
        this.items = this.items.filter(item => !pathsToRemove.has(item.file_path));

        const removedCount = originalLength - this.items.length;
        if (removedCount === 0) return false;

        this.totalItems = Math.max(0, this.totalItems - removedCount);

        // Update the spacer height
        this.updateSpacerHeight();

        // Re-render to fill gaps left by removed items
        this.clearRenderedItems();
        this.scheduleRender();

        console.log(`Removed ${removedCount} items from virtual scroller data`);
        return true;
    }

    // Add keyboard navigation methods
    handlePageUpDown(direction) {
        // Prevent duplicate animations by checking last trigger time
        const now = Date.now();
        if (this.lastPageNavTime && now - this.lastPageNavTime < 300) {
            return; // Ignore rapid repeated triggers
        }
        this.lastPageNavTime = now;

        const scrollContainer = this.scrollContainer;
        const viewportHeight = scrollContainer.clientHeight;

        // Calculate scroll distance (one viewport minus 10% overlap for context)
        const scrollDistance = viewportHeight * 0.9;

        // Determine the new scroll position
        const newScrollTop = scrollContainer.scrollTop + (direction === 'down' ? scrollDistance : -scrollDistance);

        // Remove any existing transition indicators
        this.removeExistingTransitionIndicator();

        // Scroll to the new position with smooth animation
        scrollContainer.scrollTo({
            top: newScrollTop,
            behavior: 'smooth'
        });

        // Page transition indicator removed
        // this.showTransitionIndicator();

        // Force render after scrolling
        setTimeout(() => this.renderItems(), 100);
        setTimeout(() => this.renderItems(), 300);
    }

    // Helper to remove existing indicators
    removeExistingTransitionIndicator() {
        const existingIndicator = document.querySelector('.page-transition-indicator');
        if (existingIndicator) {
            existingIndicator.remove();
        }
    }

    scrollToTop() {
        this.removeExistingTransitionIndicator();

        // Page transition indicator removed
        // this.showTransitionIndicator();

        this.scrollContainer.scrollTo({
            top: 0,
            behavior: 'smooth'
        });

        // Force render after scrolling
        setTimeout(() => this.renderItems(), 100);
    }

    scrollToBottom() {
        this.removeExistingTransitionIndicator();

        // Page transition indicator removed
        // this.showTransitionIndicator();

        // Start loading all remaining pages to ensure content is available
        this.loadRemainingPages().then(() => {
            // After loading all content, scroll to the very bottom
            const maxScroll = this.scrollContainer.scrollHeight - this.scrollContainer.clientHeight;
            this.scrollContainer.scrollTo({
                top: maxScroll,
                behavior: 'smooth'
            });
        });
    }

    // New method to load all remaining pages
    async loadRemainingPages() {
        // If we're already at the end or loading, don't proceed
        if (!this.hasMore || this.isLoading) return;

        console.log('Loading all remaining pages for End key navigation...');

        // Keep loading pages until we reach the end
        while (this.hasMore && !this.isLoading) {
            await this.loadMoreItems();

            // Force render after each page load
            this.renderItems();

            // Small delay to prevent overwhelming the browser
            await new Promise(resolve => setTimeout(resolve, 50));
        }

        console.log('Finished loading all pages');

        // Final render to ensure all content is displayed
        this.renderItems();
    }

    /**
     * Find the index of an item by its file path.
     * @param {string} filePath
     * @returns {number} index of the item or -1 when not found
     */
    findIndexByFilePath(filePath) {
        if (!filePath) return -1;
        return this.items.findIndex(item => item.file_path === filePath);
    }

    /**
     * Return navigation state for the given item.
     * @param {string} filePath
     * @returns {{index: number, hasPrev: boolean, hasNext: boolean, loadedItems: number, totalItems: number}}
     */
    getNavigationState(filePath) {
        const index = this.findIndexByFilePath(filePath);
        const hasPrev = index > 0;
        const hasNext = index !== -1 && (index < this.items.length - 1 || this.hasMore);

        return {
            index,
            hasPrev,
            hasNext,
            loadedItems: this.items.length,
            totalItems: this.totalItems
        };
    }

    /**
     * Get the adjacent item relative to the provided file path.
     * When the target index falls outside the loaded window and more pages
     * are available, this method will request additional pages until the
     * target item is available or no more data exists.
     * @param {string} filePath
     * @param {'prev' | 'next'} direction
     * @returns {Promise<{item: Object, index: number} | null>}
     */
    async getAdjacentItemByFilePath(filePath, direction = 'next') {
        const currentIndex = this.findIndexByFilePath(filePath);
        if (currentIndex === -1) return null;

        const offset = direction === 'prev' ? -1 : 1;
        let targetIndex = currentIndex + offset;

        if (targetIndex < 0) {
            return null;
        }

        // Attempt to load more items if needed to reach the target index
        let safetyCounter = 0;
        while (targetIndex >= this.items.length && this.hasMore && safetyCounter < 10) {
            safetyCounter++;
            const newItems = await this.loadMoreItems();
            if (!newItems || newItems.length === 0) {
                break;
            }
        }

        if (targetIndex < 0 || targetIndex >= this.items.length) {
            return null;
        }

        return {
            item: this.items[targetIndex],
            index: targetIndex
        };
    }

    /**
     * Show a grid-scoped loading indicator (replaces full-page overlay)
     * Only covers the card grid area, leaving header/sidebar unaffected.
     */
    showGridLoading() {
        // Remove any stale overlay from a prior deferred hide (e.g. from final rAF)
        this.hideGridLoading();
        const overlay = document.createElement('div');
        overlay.className = 'grid-loading-overlay';
        const spinner = document.createElement('div');
        spinner.className = 'loading-spinner';
        overlay.appendChild(spinner);
        this.gridElement.appendChild(overlay);
        this.gridLoadingOverlay = overlay;
    }

    /**
     * Hide the grid-scoped loading indicator.
     */
    hideGridLoading() {
        if (this.gridLoadingOverlay) {
            this.gridLoadingOverlay.remove();
            this.gridLoadingOverlay = null;
        }
    }
}
