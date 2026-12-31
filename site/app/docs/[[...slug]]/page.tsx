import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { slugOf } from '../parts';
import { GITHUB, GROUPS, TOPICS } from '../topics';

type Props = { params: Promise<{ slug?: string[] }> };

// Every page is made at build time. Any other address under /docs is "not found".
export const dynamicParams = false;
export const generateStaticParams = () => TOPICS.map((t) => ({ slug: t.slug ? [t.slug] : [] }));

const topicOf = async ({ params }: Props) => {
  const slug = (await params).slug?.join('/') ?? '';
  return TOPICS.findIndex((t) => t.slug === slug);
};

export async function generateMetadata(props: Props): Promise<Metadata> {
  const topic = TOPICS[await topicOf(props)];
  if (!topic) return {};
  const title = `${topic.title} · STEQ docs`;
  const images = ['/og.png'];
  return { title, description: topic.intro, openGraph: { title, description: topic.intro, images }, twitter: { card: 'summary_large_image', title, description: topic.intro, images } };
}

function Chevron({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" className={`shrink-0 ${className}`}>
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** All topics. The open one is marked and shows its headings below it. */
function Menu({ open }: { open: string }) {
  return (
    <nav aria-label="Docs" className="flex flex-col gap-8">
      {GROUPS.map(([group, topics]) => (
        <div key={group}>
          <span className="font-display text-[13px] font-semibold tracking-wide text-ink uppercase">{group}</span>
          <ul className="mt-2.5 flex flex-col">
            {topics.map((t) => {
              const here = t.slug === open;
              const href = t.slug ? `/docs/${t.slug}` : '/docs';
              return (
                <li key={t.slug}>
                  <Link href={href} aria-current={here ? 'page' : undefined} className={`flex items-center justify-between gap-3 py-1.5 text-[15px] ${here ? 'font-semibold text-accent-deep' : 'text-soft hover:text-ink'}`}>
                    {t.title}
                    {t.subs.length > 0 && <Chevron className={here ? 'rotate-90' : 'text-mute'} />}
                  </Link>
                  {here && t.subs.length > 0 && (
                    <ul className="my-1 ml-1.5 flex flex-col border-l border-black/10 pl-5">
                      {t.subs.map((s) => (
                        <li key={s}>
                          <a href={`#${slugOf(s)}`} className="block py-1.5 text-[14.5px] text-soft hover:text-accent-deep">
                            {s}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Header() {
  const link = 'hidden text-[15px] font-medium text-soft hover:text-ink sm:block';
  return (
    <header className="sticky top-0 z-30 border-b border-black/[0.07] bg-bg/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-6 sm:px-8">
        <span className="flex items-center gap-3">
          <a href="/" className="flex items-center gap-2.5">
            <img src="/logo.svg" width={28} height={28} alt="" />
            <span className="font-display text-lg font-bold tracking-[0.06em]">STEQ</span>
          </a>
          <Link href="/docs" className="border-l border-black/15 pl-3 font-display text-[17px] font-medium text-soft hover:text-ink">
            Docs
          </Link>
        </span>
        <span className="flex items-center gap-6">
          <a href="/#faq" className={link}>
            FAQ
          </a>
          <a href="/demo" className={link}>
            dApp demo
          </a>
          <a href={GITHUB} target="_blank" rel="noreferrer" className={link}>
            GitHub
          </a>
          <a href="/#install" className="inline-flex h-10 items-center rounded-lg bg-ink px-4 text-[14px] font-semibold text-white hover:bg-black">
            Get STEQ
          </a>
        </span>
      </div>
    </header>
  );
}

function Step({ topic, next = false }: { topic: (typeof TOPICS)[number]; next?: boolean }) {
  return (
    <Link
      href={topic.href}
      className={`group flex items-center gap-4 rounded-2xl border border-accent-deep/30 bg-white px-5 py-4 hover:border-accent-deep ${next ? 'justify-end text-right sm:col-start-2' : ''}`}
    >
      {!next && <Chevron className="rotate-180 text-accent-deep" />}
      <span className="flex flex-col">
        <span className="text-[13px] text-mute">{next ? 'Next' : 'Previous'}</span>
        <span className="font-display text-lg font-medium text-accent-deep">{topic.title}</span>
      </span>
      {next && <Chevron className="text-accent-deep" />}
    </Link>
  );
}

export default async function Docs(props: Props) {
  const i = await topicOf(props);
  const topic = TOPICS[i];
  if (!topic) notFound();
  const before = TOPICS[i - 1];
  const after = TOPICS[i + 1];
  return (
    <>
      <Header />
      <div className="mx-auto grid max-w-7xl gap-8 px-6 pb-24 sm:px-8 lg:grid-cols-[250px_minmax(0,1fr)] lg:gap-20">
        <aside className="hidden lg:block">
          <div className="sticky top-16 max-h-[calc(100vh-4rem)] overflow-y-auto py-12 pr-2">
            <Menu open={topic.slug} />
          </div>
        </aside>
        <main className="max-w-3xl min-w-0 pt-6 lg:pt-12">
          <details key={topic.slug} className="group/menu mb-9 rounded-2xl border border-line bg-white px-5 lg:hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-3.5 font-semibold [&::-webkit-details-marker]:hidden">
              All topics
              <Chevron className="rotate-90 text-mute group-open/menu:-rotate-90" />
            </summary>
            <div className="border-t border-line py-5">
              <Menu open={topic.slug} />
            </div>
          </details>
          <span className="text-sm font-medium text-accent-deep">{topic.group}</span>
          <h1 className="mt-2 font-display text-4xl leading-[1.08] font-semibold tracking-tight sm:text-5xl">{topic.title}</h1>
          <p className="mt-4 text-lg leading-relaxed text-soft">{topic.intro}</p>
          <div className="mt-8 border-t border-line pt-3 [&>h2:first-child]:mt-5">{topic.body()}</div>
          <div className="mt-14 grid gap-3 sm:grid-cols-2">
            {before && <Step topic={before} />}
            {after && <Step topic={after} next />}
          </div>
          <p className="mt-8 text-[14px] text-mute">
            Something missing or wrong?{' '}
            <a href={`${GITHUB}/issues`} target="_blank" rel="noreferrer" className="underline underline-offset-[3px] hover:text-ink">
              Tell us on GitHub
            </a>
            .
          </p>
        </main>
      </div>
    </>
  );
}
