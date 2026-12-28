// What counts as "something is open on top of the page", in one place, for
// everything that asks (tab swiping, the scroll lock, Android's back gesture).
//
// A sheet or popup on its way out carries data-closing and no longer counts.
// Its exit animation can fail to finish (it does after a delete is confirmed on
// top of another sheet), and an invisible leftover used to block swiping
// between tabs until the app was restarted (Dec 2026).
export const OVERLAY_OPEN = ".fd-modal-overlay:not([data-closing])";
export const LAYER_OPEN = `.fd-room, .fd-lock, ${OVERLAY_OPEN}, .fd-datefield__backdrop`;
export const MENU_OPEN = '[role="menu"], [role="listbox"]';
