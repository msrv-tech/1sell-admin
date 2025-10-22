1sell Admin Portal (public)

Публичный каркас админ‑панели на Next.js (TypeScript). Фронт headless; конфигурация берётся из Core API (/api/v1/meta/auth-config).

- Требования: Node.js LTS (>= 20)
- Dev: npm run dev (порт 4000)
- Build: npm run build → npm start

Структура:
- src/app — App Router, страницы layout.tsx, page.tsx

Безопасность: токены не хранятся в JS, рекомендуется BFF‑паттерн (SSR/прокси).
