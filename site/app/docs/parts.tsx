import type { ReactNode } from 'react';

export const slugOf = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

export function A({ href, children }: { href: string; children: ReactNode }) {
  const external = href.startsWith('http');
  return (
    <a href={href} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})} className="font-medium text-accent-deep underline decoration-accent-deep/30 underline-offset-[3px] hover:decoration-accent-deep">
      {children}
    </a>
  );
}

export const B = ({ children }: { children: ReactNode }) => <b className="font-semibold text-ink">{children}</b>;
export const P = ({ children }: { children: ReactNode }) => <p className="mt-5 leading-relaxed text-soft">{children}</p>;
export const Code = ({ children }: { children: ReactNode }) => <code className="rounded bg-ink/[0.06] px-1.5 py-0.5 font-mono text-[0.88em] break-words text-ink">{children}</code>;

/** A heading of a topic. The menu on the left links to it, so its text has to be in the topic's `subs`. */
export function H({ children }: { children: string }) {
  return (
    <h2 id={slugOf(children)} className="mt-12 scroll-mt-24 font-display text-2xl font-semibold tracking-tight">
      {children}
    </h2>
  );
}

export function List({ children, ordered = false }: { children: ReactNode; ordered?: boolean }) {
  const cls = 'mt-5 flex flex-col gap-3 pl-6 leading-relaxed text-soft marker:text-mute';
  return ordered ? <ol className={`${cls} list-decimal`}>{children}</ol> : <ul className={`${cls} list-disc`}>{children}</ul>;
}

export function Note({ children, warn = false }: { children: ReactNode; warn?: boolean }) {
  return (
    <div className={`mt-6 rounded-2xl border px-5 py-4 text-[15px] leading-relaxed ${warn ? 'border-[#e5b567]/60 bg-[#fdf6e7] text-[#6b4a12]' : 'border-accent-deep/20 bg-accent/15 text-ink'}`}>
      {children}
    </div>
  );
}

export function Block({ children }: { children: string }) {
  return (
    <pre tabIndex={0} className="mt-6 overflow-x-auto rounded-2xl bg-night px-5 py-4 font-mono text-[13px] leading-relaxed text-white/85">
      <code>{children}</code>
    </pre>
  );
}

export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div tabIndex={0} className="mt-6 overflow-x-auto rounded-2xl border border-line bg-white">
      <table className="w-full text-left text-[14px] sm:text-[15px]">
        <thead>
          <tr className="border-b border-line text-[13px] text-mute">
            {head.map((h, i) => (
              <th key={i} scope="col" className="px-3 py-3 font-semibold sm:px-5">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r, i) => (
            <tr key={i} className="align-top">
              {r.map((c, j) => (
                <td key={j} className={`px-3 py-3 leading-relaxed sm:px-5 ${j === 0 ? 'font-medium' : 'text-soft'}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
