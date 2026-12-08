'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { accessCookie, checkAccess, core, CoreError, failure, seller, sellerToken, shopApi, shopHref, type Shop } from './core';

export type FormResult = { message: string; secret?: string };

const cookieOptions = {
  httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/',
} as const;

function field(data: FormData, name: string, max: number, trim = true) {
  const raw = data.get(name);
  if (typeof raw !== 'string') throw new CoreError(400);
  const value = trim ? raw.trim() : raw;
  if (!value || value.length > max) throw new CoreError(400);
  return value;
}

export async function emailCode(action: 'send' | 'confirm', _: FormResult, data: FormData): Promise<FormResult> {
  try {
    const email = field(data, 'email', 254);
    if (action === 'send') {
      await core('/auth/signup', { method: 'POST', body: { email } });
      return { message: 'Запрос кода принят. Проверьте почту.' };
    }
    const result = await core<{ status: string }>('/auth/confirm', {
      method: 'POST', body: { email, code: field(data, 'code', 4) },
    });
    if (result.status !== 'confirmed') throw new CoreError(400);
    return { message: 'Почта подтверждена. Запросите новый код для входа.' };
  } catch (error) {
    return { message: failure(error) };
  }
}

export async function login(_: FormResult, data: FormData): Promise<FormResult> {
  let destination = '/';
  try {
    const email = field(data, 'email', 254);
    const mode = field(data, 'mode', 8);
    if (mode !== 'otp' && mode !== 'password') throw new CoreError(400);
    const body = mode === 'otp'
      ? { email, otp_code: field(data, 'credential', 4) }
      : { email, password: field(data, 'credential', 1024, false) };
    const { access_token: token, expires_in: ttl } = await core<{ access_token: string; expires_in: number }>(
      '/auth/login', { method: 'POST', body },
    );
    if (!token || !Number.isSafeInteger(ttl) || ttl <= 0) throw new CoreError(502);
    const shops = await core<Shop[]>(seller, { token });
    if (shops.length === 1) {
      await checkAccess(shops[0].tenant_id, token);
      destination = shopHref(shops[0].tenant_id);
    }
    (await cookies()).set(accessCookie, token, { ...cookieOptions, maxAge: ttl });
  } catch (error) {
    return { message: failure(error) };
  }
  redirect(destination);
}

export async function logout() {
  (await cookies()).set(accessCookie, '', { ...cookieOptions, maxAge: 0 });
  redirect('/');
}

export async function acceptInvitation(_: FormResult, data: FormData): Promise<FormResult> {
  let destination: string;
  try {
    const tenant = field(data, 'tenant', 128);
    const token = await sellerToken();
    await core(`${shopApi(tenant)}/invitations/accept`, {
      method: 'POST', token, body: { token: field(data, 'invitation', 43) },
    });
    destination = shopHref(tenant);
  } catch (error) {
    return { message: failure(error) };
  }
  redirect(destination);
}

type Change = 'invite' | 'revoke' | 'product' | 'photo' | 'fulfillment' | 'psp';

const permission: Record<Change, string> = {
  invite: 'staff.manage', revoke: 'staff.manage', product: 'catalog.write', photo: 'catalog.write',
  fulfillment: 'orders.write', psp: 'integrations.manage',
};

export async function changeShop(tenant: string, change: Change, _: FormResult, data: FormData): Promise<FormResult> {
  try {
    const token = await sellerToken();
    const path = shopApi(tenant);
    await checkAccess(tenant, token, permission[change]);
    switch (change) {
      case 'invite': {
        const issued = await core<{ token: string; expires_at: string }>(`${path}/invitations`, {
          method: 'POST', token, body: { email: field(data, 'email', 254) },
        });
        return { message: `Приглашение для магазина ${tenant}. Действует до ${issued.expires_at}.`, secret: issued.token };
      }
      case 'revoke': {
        const id = field(data, 'user', 19);
        if (!/^[1-9]\d*$/.test(id)) throw new CoreError(400);
        await core(`${path}/staff/${id}`, { method: 'DELETE', token });
        break;
      }
      case 'product': {
        const externalId = field(data, 'external_id', 128);
        const title = field(data, 'title', 255);
        let offer: { sku: string; price: string; stock: number } | undefined;
        if (['sku', 'price', 'stock'].some(name => Boolean(data.get(name)))) {
          const sku = field(data, 'sku', 128);
          const price = field(data, 'price', 13).replace(',', '.');
          const stock = field(data, 'stock', 9);
          if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(price) || Number(price) <= 0 || !/^\d{1,9}$/.test(stock)) {
            throw new CoreError(400);
          }
          offer = { sku, price, stock: Number(stock) };
        }
        await core(`${path}/catalog`, {
          method: 'PUT', token, body: {
            external_id: externalId, title, offer,
          },
        });
        break;
      }
      case 'photo': {
        const photo = data.get('photo');
        if (!(photo instanceof File) || !photo.size) throw new CoreError(400);
        if (photo.size > 900 * 1024) throw new CoreError(413);
        const upload = new FormData();
        upload.set('external_id', field(data, 'external_id', 128));
        upload.set('photo', photo);
        await core(`${path}/catalog/photo`, { method: 'POST', token, body: upload });
        revalidatePath(shopHref(tenant));
        return { message: 'Обложка сохранена.' };
      }
      case 'fulfillment': {
        const id = field(data, 'order', 128);
        const status = field(data, 'status', 10);
        if (!['packed', 'shipped', 'delivered'].includes(status) || id === '.' || id === '..' || /[/\\]/.test(id)) {
          throw new CoreError(400);
        }
        await core(`${path}/orders/${encodeURIComponent(id)}/fulfillment`, {
          method: 'PATCH', token, body: { status },
        });
        break;
      }
      case 'psp': {
        if (field(data, 'profile', 32) !== 'configured-test') throw new CoreError(400);
        const { provider } = await core<{ provider: string }>(`${path}/payment-profile/check`, { method: 'POST', token });
        return { message: provider };
      }
      default:
        throw new CoreError(400);
    }
    revalidatePath(shopHref(tenant));
    return { message: 'Изменения сохранены.' };
  } catch (error) {
    return { message: failure(error) };
  }
}
