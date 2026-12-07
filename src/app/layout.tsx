import React from 'react';
import './styles.css';

export const metadata = {
  title: '1sell Admin',
  description: 'Кабинет продавца 1sell'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
