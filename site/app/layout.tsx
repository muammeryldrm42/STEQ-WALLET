import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'STEQ Wallet: the post-quantum Stellar wallet',
  description:
    'STEQ keeps your Stellar funds in a vault that only obeys ML-DSA-65 signatures, verified on chain. Send, swap and receive, quantum-safe.',
  icons: { icon: '/icon.png' },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
