/**
 * Give touch users an explicit entry point to the existing card context menus.
 * The button emits the same event as a mouse right-click, so normal and bulk
 * selection rules stay centralized in the context-menu coordinator.
 */
export function attachCardContextMenuButton(card) {
    const button = card.querySelector('[data-card-context-menu]');
    if (!button) return;

    button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();

        const rect = button.getBoundingClientRect();
        button.dispatchEvent(new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            button: 2,
            clientX: rect.right,
            clientY: rect.bottom + 4,
        }));
    });
}
