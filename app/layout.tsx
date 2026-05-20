import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Captain H-Beard — Hedera Pirate Agent',
  description:
    "Chat with a pirate captain who manages yer Hedera testnet treasure, logs every voyage to an HCS topic, and does pretty much anything on Hedera through a simple chat.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
