import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'İYTE OYUNCULARI MOBİL',
  description: 'İYTE Oyuncuları Prova, Yoklama ve Ekip Paneli',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    title: 'İYTE OYUNCULARI MOBİL',
    statusBarStyle: 'black-translucent',
  },
  icons: {
    icon: '/logo.png',
    apple: '/logo.png',
  },
};

export const viewport: Viewport = {
  themeColor: '#991b1b',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="tr">
      <body className="bg-zinc-950 text-zinc-100 antialiased">{children}</body>
    </html>
  );
}
