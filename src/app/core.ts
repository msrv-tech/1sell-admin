import { cookies } from 'next/headers';

export type Shop = { tenant_id: string; name: string; role: 'owner' | 'staff' };
export type Access = Shop & { operations: string[] };

export const accessCookie = process.env.NODE_ENV === 'production' ? '__Host-1sell-access' : '1sell-access';
export const seller = '/seller/shops';

function segment(id: string) {
  if (!id || id === '.' || id === '..' || /[/\\]/.test(id)) throw new CoreError(400);
  return encodeURIComponent(id);
}

export const shopApi = (tenant: string) => `${seller}/${segment(tenant)}`;
export const shopHref = (tenant: string) => `/shops/${segment(tenant)}`;

export class CoreError extends Error {
  constructor(public status: number) {
    super(`Core HTTP ${status}`);
  }
}

export function failure(error: unknown) {
  const messages: Record<number, string> = {
    400: 'Проверьте введённые данные.',
    401: 'Войдите снова или проверьте данные для входа.',
    403: 'Доступ запрещён.',
    404: 'Запись не найдена.',
    409: 'Действие недоступно в текущем состоянии.',
    410: 'Срок действия приглашения истёк.',
    413: 'Загрузите фото размером до 900 КБ.',
    422: 'Проверьте введённые данные.',
    429: 'Слишком много запросов. Повторите позже.',
  };
  return (error instanceof CoreError && messages[error.status]) || 'Сервис временно недоступен.';
}

export async function core<T>(
  path: string,
  { method = 'GET', body, token }: { method?: string; body?: object; token?: string } = {},
): Promise<T> {
  const base = process.env.CORE_BASE_URL;
  if (!base) throw new CoreError(503);
  const headers = new Headers({ Accept: 'application/json', 'Accept-Language': 'ru' });
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const multipart = body instanceof FormData;
  if (body && !multipart) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${base.replace(/\/$/, '')}/api/v1${path}`, {
    method,
    headers,
    body: multipart ? body : body && JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new CoreError(response.status);
  return response.status === 204 ? undefined as T : await response.json() as T;
}

export async function sellerToken() {
  const token = (await cookies()).get(accessCookie)?.value;
  if (!token) throw new CoreError(401);
  return token;
}

export async function checkAccess(tenant: string, token: string, operation?: string) {
  const query = operation ? `?operation=${encodeURIComponent(operation)}` : '';
  return core<Access>(`${shopApi(tenant)}/access${query}`, { token });
}

export function offset(value: string | string[] | undefined) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return 0;
  const number = Number(value);
  return number <= 2_147_483_547 ? number : 0;
}
