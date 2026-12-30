// The part of Chrome that the wallet's screens use, for the page inside the Android app.
//
// The screens ask the wallet with chrome.runtime.sendMessage: here that goes to the worker, which runs the extension's
// background file. The worker cannot reach the phone's storage itself, so its writes come through this page.
import type { Changes, ToPage, ToWorker, Write } from './wire';

/** What the app's Java side offers (SteqNative.java), through Capacitor's bridge. */
interface Bridge {
  nativePromise<T>(plugin: string, method: string, options?: object): Promise<T>;
  addListener(plugin: string, event: string, callback: (data: unknown) => void): unknown;
}
const bridge = (window as unknown as { Capacitor: Bridge }).Capacitor;
const native = <T = void>(method: string, options: object = {}) => bridge.nativePromise<T>('SteqNative', method, options);

type Listener = (changes: Changes, area: string) => void;
const listeners = new Set<Listener>();
const waiting = new Map<number, { resolve: (r: unknown) => void; reject: (e: Error) => void }>();
const ports = new Map<number, Set<() => void>>();
let next = 0;
let broken: string | null = null;

const worker = new Worker('worker.js', { type: 'module' });
const tell = (m: ToWorker) => worker.postMessage(m);

function fail(why: string) {
  broken = why;
  for (const w of waiting.values()) w.reject(new Error(why));
  waiting.clear();
}
worker.onerror = (e) => {
  // an error while the file is loaded: nothing will answer. Later ones belong to one request, which gets its own answer
  if (!started) fail(`the wallet could not start: ${e.message || 'unknown error'}`);
};

const save = (w: Write) => (w.op === 'set' ? native('set', { items: w.items }) : w.op === 'remove' ? native('remove', { keys: w.keys }) : native('clear'));

let started = false;
worker.onmessage = ({ data: m }: MessageEvent<ToPage>) => {
  started = true;
  if (m.t === 'reply') {
    waiting.get(m.id)?.resolve(m.res);
    waiting.delete(m.id);
  } else if (m.t === 'save') {
    save(m.write).then(
      () => tell({ t: 'saved', id: m.id }),
      (e: Error) => tell({ t: 'saved', id: m.id, error: e.message || 'the phone did not save it' }),
    );
  } else if (m.t === 'changed') {
    for (const l of [...listeners]) l(m.changes, m.area);
  } else if (m.t === 'done') {
    void native('locked');
  } else if (m.t === 'due') {
    void native('lockIn', { ms: m.ms });
  } else {
    for (const l of ports.get(m.id) ?? []) l();
    ports.delete(m.id);
  }
};

native<{ items: Record<string, string> }>('read').then(
  ({ items }) => tell({ t: 'init', items: Object.fromEntries(Object.entries(items).map(([k, v]) => [k, JSON.parse(v) as unknown])) }),
  // never start on an empty wallet when the saved one could not be read
  (e: Error) => fail(`STEQ could not read its saved wallet: ${e.message}. Close the app and open it again.`),
);

const app = {
  runtime: {
    id: 'steq-android',
    getURL: (path: string) => new URL(path, `${location.origin}/`).href,
    getManifest: () => ({ version: __VERSION__ }),
    sendMessage: (req: unknown) =>
      new Promise((resolve, reject) => {
        if (broken) return reject(new Error(broken));
        const id = ++next;
        waiting.set(id, { resolve, reject });
        tell({ t: 'ask', id, req });
      }),
    connect: ({ name }: { name: string }) => {
      const id = ++next;
      const gone = new Set<() => void>();
      ports.set(id, gone);
      tell({ t: 'port', id, name });
      return {
        name,
        onDisconnect: { addListener: (l: () => void) => gone.add(l), removeListener: (l: () => void) => gone.delete(l) },
        disconnect: () => {
          if (ports.delete(id)) tell({ t: 'portClosed', id });
        },
      };
    },
  },
  storage: { onChanged: { addListener: (l: Listener) => listeners.add(l), removeListener: (l: Listener) => listeners.delete(l) } },
};
Object.defineProperty(globalThis, 'chrome', { value: app, configurable: true, writable: true });

// Recovery words that are copied are marked as sensitive, so Android does not show them in its preview.
Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text: string) => native('copy', { text }) }, configurable: true });

// ---------- the phone's back button ----------

const shown = (e: HTMLElement) => e.getClientRects().length > 0;
/** Does what the screen itself offers: back in a dialog, closing it, back to a list, back to the wallet. Then the app goes away. */
function back() {
  const dialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].filter(shown).at(-1);
  if (dialog) {
    const button = dialog.querySelector<HTMLButtonElement>('button[aria-label="Back"]') ?? dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
    if (button) return button.click();
    return window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  }
  const list = [...document.querySelectorAll<HTMLButtonElement>('button')].filter(shown).find((b) => /^(← |‹ ?Back$|Back$)/.test(b.textContent?.trim() ?? ''));
  if (list) return list.click();
  const wallet = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].filter(shown).find((b) => b.textContent === 'Wallet');
  if (wallet && wallet.getAttribute('aria-selected') === 'false') return wallet.click();
  void native('leave');
}
bridge.addListener('SteqNative', 'back', back);

// ---------- in front, or not ----------

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    void native('front');
    tell({ t: 'resume' });
  } else {
    tell({ t: 'away' });
  }
});
bridge.addListener('SteqNative', 'due', () => tell({ t: 'resume' }));
