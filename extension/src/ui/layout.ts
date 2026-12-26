import { hasWindows } from '../lib/browser';
import { call, type OpenAs } from '../lib/messages';

/** Where this page stands: in the side panel, in the popup under the toolbar icon, or in a tab of its own ("wide"). */
export const layout = document.body.dataset.layout as OpenAs | 'wide';

/** Opens the wallet in a tab, or goes to the one that is open already. `hash` names what to show there. */
export async function openFullPage(hash = '') {
  const url = chrome.runtime.getURL('desktop.html');
  const contexts = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB] }).catch(() => []);
  const existing = contexts.find((c) => c.documentUrl?.startsWith(url) && c.tabId >= 0);
  if (existing) {
    await chrome.tabs.update(existing.tabId, hash ? { active: true, url: url + hash } : { active: true });
    if (hasWindows && existing.windowId >= 0) await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: url + hash });
  }
  window.close();
}

/** The screens that show recovery words or ask for them. */
export type WordScreen = 'backups' | 'vaultkey' | 'import';

/**
 * Chrome closes the popup at the first click next to it, and whatever was typed or shown there is gone. So from the
 * popup these screens open in a tab, and `here` opens them in place everywhere else.
 */
export const openWords = (screen: WordScreen, here: () => void) => (layout === 'popup' ? void openFullPage(`#${screen}`) : here());

/** Changes what the toolbar icon opens. In the panel or the popup, this one closes and the other one takes its place. */
export async function switchTo(as: OpenAs) {
  const { id: windowId } = await chrome.windows.getCurrent();
  // before Chrome 127 only a click on the icon opens a popup: then the panel stays, with the text below
  const moves = layout !== 'wide' && layout !== as && (as === 'panel' || Boolean(chrome.action.openPopup));
  await call({ type: 'setOpenAs', as, popupIn: moves && as === 'popup' ? windowId : undefined });
  if (moves && as === 'panel') await chrome.sidePanel.open({ windowId: windowId! });
  if (moves) window.close();
  return `From now on the STEQ icon in the toolbar opens ${as === 'popup' ? 'a popup window' : 'the side panel'}.`;
}
