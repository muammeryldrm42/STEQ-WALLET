// What the page and the worker say to each other. Both are ours and live inside the app: no website can reach them.

export type Items = Record<string, unknown>;
export type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;

export type ToWorker =
  /** the saved items, read once at the start */
  | { t: 'init'; items: Items }
  | { t: 'ask'; id: number; req: unknown }
  /** a write reached the phone's storage, or did not */
  | { t: 'saved'; id: number; error?: string }
  | { t: 'port'; id: number; name: string }
  | { t: 'portClosed'; id: number }
  /** the app is in front again, or Android woke it: do what is due */
  | { t: 'resume' }
  /** the app leaves the front: when is the next thing due? */
  | { t: 'away' };

export type Write = { op: 'set'; items: Record<string, string> } | { op: 'remove'; keys: string[] } | { op: 'clear' };

export type ToPage =
  | { t: 'reply'; id: number; res: unknown }
  | { t: 'save'; id: number; write: Write }
  | { t: 'changed'; changes: Changes; area: 'local' | 'session' }
  | { t: 'portClosed'; id: number }
  /** what was due is done */
  | { t: 'done' }
  /** the auto-lock is due in so many milliseconds */
  | { t: 'due'; ms: number };
