// Content script: the bridge between window.steq (in the page) and the
// background service worker. The background reads the site's origin from Chrome
// (sender.origin), never from the page. The only thing added here is the time of
// the last real click or key press on the page (not where or which): a site that
// was told no cannot open another STEQ window before the next one.

const METHODS = new Set(['getAddress', 'getNetwork', 'getPublicKey', 'getCourier', 'signTransaction', 'signAuthEntry', 'signMessage', 'disconnect']);

const script = document.createElement('script');
script.src = chrome.runtime.getURL('inpage.js');
script.async = false;
(document.head || document.documentElement).appendChild(script);
script.onload = () => script.remove();

let input = 0;
for (const type of ['pointerdown', 'keydown']) {
  window.addEventListener(type, (ev) => void (ev.isTrusted && (input = Date.now())), { capture: true, passive: true });
}

window.addEventListener('message', (ev: MessageEvent) => {
  if (ev.source !== window || ev.origin !== window.location.origin) return;
  const d = ev.data as { source?: string; id?: string; method?: string; params?: unknown };
  if (d?.source !== 'steq-inpage' || typeof d.id !== 'string' || typeof d.method !== 'string' || !METHODS.has(d.method)) return;
  const reply = (body: { result?: unknown; error?: { code: number; message: string } }) =>
    window.postMessage({ source: 'steq-content', id: d.id, ...body }, window.location.origin);
  try {
    chrome.runtime.sendMessage({ type: 'dapp', method: d.method, params: d.params ?? {}, input }, (res?: { ok: boolean; data?: unknown; error?: string; code?: number }) => {
      if (chrome.runtime.lastError || !res) reply({ error: { code: -1, message: 'STEQ did not answer. Reload the page and try again.' } });
      else if (res.ok) reply({ result: res.data });
      else reply({ error: { code: res.code ?? -4, message: res.error ?? 'request failed' } });
    });
  } catch {
    reply({ error: { code: -1, message: 'STEQ was updated or disabled. Reload the page.' } });
  }
});
