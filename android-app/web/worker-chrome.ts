// The part of Chrome that the wallet's background file uses, for the worker inside the Android app.
//
//  - storage.local: the phone's storage, private to the app (SteqNative.java). It holds what the extension keeps there:
//    the words sealed with the password, and settings.
//  - storage.session: this worker's memory only. When Android ends the app, it is gone, and the wallet is locked.
//  - alarms: the auto-lock. Android stops timers of an app in the background, so the phone wakes the app for it (Awake.java), and
//    it is checked again on the way back.
//  - websites, windows and the toolbar do not exist here.
import type { Changes, Items, ToPage, ToWorker, Write } from './wire';

const say = (m: ToPage) => postMessage(m);
const copy = <T>(v: T): T => structuredClone(v);

/** A chrome.*.onSomething with its listeners. */
function event<A extends unknown[]>() {
  const all = new Set<(...a: A) => unknown>();
  return {
    addListener: (l: (...a: A) => unknown) => void all.add(l),
    removeListener: (l: (...a: A) => unknown) => void all.delete(l),
    fire: (...a: A) => [...all].map((l) => l(...a)),
  };
}

// ---------- storage ----------

let open!: () => void;
/** Settles once the saved items are here. Every read and write waits for it. */
const ready = new Promise<void>((r) => (open = r));
const saves = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();
let next = 0;

/** Hands a write to the phone. It counts, here too, only once the phone has it. */
const persist = (write: Write) =>
  new Promise<void>((resolve, reject) => {
    const id = ++next;
    saves.set(id, { resolve, reject });
    say({ t: 'save', id, write });
  });

function area(name: 'local' | 'session', write: (w: Write) => Promise<void>) {
  const held = new Map<string, unknown>();
  const apply = (put: Items, gone: string[]) => {
    const changes: Changes = {};
    for (const [k, newValue] of Object.entries(put)) {
      const oldValue = held.get(k);
      held.set(k, newValue);
      if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) changes[k] = { oldValue, newValue };
    }
    for (const k of gone) {
      if (!held.has(k)) continue;
      changes[k] = { oldValue: held.get(k) };
      held.delete(k);
    }
    if (Object.keys(changes).length) say({ t: 'changed', changes, area: name });
  };
  return {
    fill: (items: Items) => Object.entries(items).forEach(([k, v]) => held.set(k, v)),
    api: {
      async get(keys?: string | string[] | null): Promise<Items> {
        await ready;
        const wanted = keys === undefined || keys === null ? [...held.keys()] : [keys].flat();
        return Object.fromEntries(wanted.filter((k) => held.has(k)).map((k) => [k, copy(held.get(k))]));
      },
      async set(items: Items): Promise<void> {
        // like Chrome: what JSON cannot say is left out
        const text = Object.fromEntries(Object.entries(items).flatMap(([k, v]) => (JSON.stringify(v) === undefined ? [] : [[k, JSON.stringify(v)]])));
        await ready;
        await write({ op: 'set', items: text });
        apply(Object.fromEntries(Object.entries(text).map(([k, v]) => [k, JSON.parse(v) as unknown])), []);
      },
      async remove(keys: string | string[]): Promise<void> {
        await ready;
        await write({ op: 'remove', keys: [keys].flat() });
        apply({}, [keys].flat());
      },
      async clear(): Promise<void> {
        await ready;
        await write({ op: 'clear' });
        apply({}, [...held.keys()]);
      },
      setAccessLevel: async () => undefined,
    },
  };
}
const local = area('local', persist);
const session = area('session', async () => undefined);

// ---------- alarms ----------

const alarms = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>();
const onAlarm = event<[{ name: string }]>();
function ring(name: string) {
  clearTimeout(alarms.get(name)?.timer);
  if (alarms.delete(name)) onAlarm.fire({ name });
}

// ---------- the pages that ask ----------

const id = 'steq-android';
const home = `${location.origin}/`;
const sender = { id, url: home };
const onMessage = event<[unknown, typeof sender, (r: unknown) => void]>();
interface Port {
  name: string;
  sender: typeof sender;
  onDisconnect: ReturnType<typeof event<[]>>;
  disconnect: () => void;
}
const onConnect = event<[Port]>();
const ports = new Map<number, Port>();
const onStartup = event<[]>();

const none = () => Promise.reject(new Error('not in the app'));
const api = {
  runtime: { id, getURL: (path: string) => home + path, onMessage, onConnect, onStartup, onInstalled: event<[]>(), getContexts: async () => [] },
  storage: { local: local.api, session: session.api },
  alarms: {
    onAlarm,
    create: async (name: string, { delayInMinutes }: { delayInMinutes: number }) => {
      clearTimeout(alarms.get(name)?.timer);
      const ms = delayInMinutes * 60_000;
      alarms.set(name, { at: Date.now() + ms, timer: setTimeout(() => ring(name), ms) });
    },
    clear: async (name: string) => {
      clearTimeout(alarms.get(name)?.timer);
      return alarms.delete(name);
    },
  },
  action: { onClicked: event<[{ windowId: number }]>(), setPopup: async () => undefined },
  tabs: { onRemoved: event<[number]>(), get: none, create: none, update: none, remove: none },
};
Object.defineProperty(globalThis, 'chrome', { value: api, configurable: true, writable: true });

/** The trial of the app cannot leave the test network, whatever a screen asks for. */
const refused = (req: unknown) => __TESTNET_ONLY__ && (req as { type?: string; network?: string }).type === 'setNetwork' && (req as { network?: string }).network !== 'testnet';

addEventListener('message', ({ data: m }: MessageEvent<ToWorker>) => {
  if (m.t === 'init') {
    local.fill(m.items);
    open();
    onStartup.fire();
  } else if (m.t === 'ask') {
    if (refused(m.req)) return say({ t: 'reply', id: m.id, res: { ok: false, error: 'this test version works on testnet only' } });
    onMessage.fire(m.req, sender, (res) => say({ t: 'reply', id: m.id, res }));
  } else if (m.t === 'saved') {
    const s = saves.get(m.id);
    saves.delete(m.id);
    if (m.error) s?.reject(new Error(m.error));
    else s?.resolve();
  } else if (m.t === 'port') {
    const end = (tellPage: boolean) => {
      if (ports.delete(m.id) && tellPage) say({ t: 'portClosed', id: m.id });
    };
    const port: Port = { name: m.name, sender, onDisconnect: event<[]>(), disconnect: () => end(true) };
    ports.set(m.id, port);
    onConnect.fire(port);
  } else if (m.t === 'portClosed') {
    const port = ports.get(m.id);
    if (ports.delete(m.id)) port?.onDisconnect.fire();
  } else if (m.t === 'away') {
    const at = Math.min(...[...alarms.values()].map((a) => a.at));
    // a second later than due, so that it is due for sure
    if (Number.isFinite(at)) say({ t: 'due', ms: Math.max(0, at - Date.now()) + 1000 });
  } else {
    for (const [name, a] of [...alarms]) if (Date.now() >= a.at) ring(name);
    say({ t: 'done' });
  }
});
