import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'License Lookup Tool',
  description: 'Check Microsoft 365 licenses for company accounts'
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="vi"><body>{children}</body></html>;
}
