// What this browser lets an extension open. Chrome on a computer has all of it.

const phone = /Android/.test(navigator.userAgent);

/** Phones, and a few browsers for computers, have no side panel: there the STEQ icon always opens the popup. */
export const hasSidePanel = !phone && Boolean(chrome.sidePanel);

/** A phone has no second window to open, and asking for one can take the browser down: there it is a tab. */
export const hasWindows = !phone && Boolean(chrome.windows);

/** On a phone the popup is as wide as the screen, not 400 x 600 pixels. */
export const popupFillsScreen = phone;
