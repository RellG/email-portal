import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Email Portal',
  description: 'Self-hosted client email sender built on the Resend API',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-surface antialiased">{children}</body>
    </html>
  );
}
