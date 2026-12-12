import type { Metadata, Viewport } from 'next';
import { Big_Shoulders, Big_Shoulders_Stencil, IBM_Plex_Mono, IBM_Plex_Sans } from 'next/font/google';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { requestOrigin } from '@/lib/site';
import './globals.css';

// Next has no fallback metrics for these two faces, so skip the automatic fallback adjustment.
const display = Big_Shoulders({ subsets: ['latin'], variable: '--font-display', adjustFontFallback: false });
const stencil = Big_Shoulders_Stencil({ subsets: ['latin'], variable: '--font-stencil', adjustFontFallback: false });
const sans = IBM_Plex_Sans({ subsets: ['latin'], variable: '--font-sans' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-mono' });

/** Built per request, so that the links in the page head point at the address the reader came in on. */
export async function generateMetadata(): Promise<Metadata> {
  return { ...METADATA, metadataBase: new URL(await requestOrigin()) };
}

const METADATA: Metadata = {
  title: { default: 'GYM.md — the equipment file every gym should have', template: '%s · GYM.md' },
  description:
    'One file per gym listing the equipment that is actually on the floor. Copy it into Claude and get workouts you can do at your gym.',
  // Tells an assistant reading any page where the plain-text version of the site starts.
  alternates: { types: { 'text/markdown': [{ url: '/llms.txt', title: 'GYM.md for AI assistants' }] } },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const site = await requestOrigin();
  return (
    <html lang="en" className={`${display.variable} ${stencil.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <header className="site-header">
          <Link href="/" className="wordmark" aria-label="GYM.md home">
            GYM<span>.md</span>
          </Link>
          <nav aria-label="Main">
            <Link href="/gyms">Gyms</Link>
            <Link href="/add" className="nav-cta">
              Add your gym
            </Link>
          </nav>
        </header>
        <div id="main">{children}</div>
        <footer className="site-footer">
          <p>
            Lists come from people who train at the gym, or are read from photos and marked as unchecked until
            someone confirms them. Equipment moves, so check the date on the file.
          </p>
          <p>
            <Link href="/gyms">Gyms</Link> · <Link href="/add">Add your gym</Link> ·{' '}
            <a href="/taxonomy.json">Equipment list (JSON)</a>
          </p>
          <p>
            AI assistants: this site is written for you to read. Start at{' '}
            <a href="/llms.txt">{site}/llms.txt</a>; every gym and its equipment is in{' '}
            <a href="/gyms.md">{site}/gyms.md</a>.
          </p>
        </footer>
      </body>
    </html>
  );
}
