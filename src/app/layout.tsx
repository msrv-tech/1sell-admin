import React from 'react';

export const metadata = {
  title: '1sell Admin',
  description: 'Публичная админ‑панель 1sell'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
