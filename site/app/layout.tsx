import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import './globals.css';

const title = 'STEQ Wallet: the post-quantum Stellar wallet';
const description =
  'STEQ keeps your Stellar funds in a vault that only obeys ML-DSA-87 signatures, verified on chain. Send, swap and receive, quantum-safe.';
// the card that chats and social sites show when someone shares a link
const card = { url: '/og.png', width: 1200, height: 630, alt: 'STEQ Wallet: quantum-safe money on Stellar' };

export const metadata: Metadata = {
  metadataBase: new URL('https://steqwallet.vercel.app'),
  title,
  description,
  icons: { icon: '/icon.png' },
  openGraph: { type: 'website', siteName: 'STEQ Wallet', title, description, images: [card] },
  twitter: { card: 'summary_large_image', title, description, images: [card] },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // Stellar Wallets Kit puts its colors on <html> before React starts. `npm run dev` would report that as an issue.
    <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
