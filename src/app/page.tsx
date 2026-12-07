import Link from 'next/link';
import { cookies } from 'next/headers';
import { ActionForm } from './action-form';
import { acceptInvitation, emailCode, login, logout } from './actions';
import { accessCookie, core, failure, seller, shopHref, type Shop } from './core';

export default async function HomePage() {
  const token = (await cookies()).get(accessCookie)?.value;
  let shops: Shop[] | undefined;
  let mode: string | undefined;
  let error: string | undefined;
  try {
    if (token) shops = await core<Shop[]>(seller, { token });
    else mode = (await core<{ auth_mode: string }>('/meta/auth-config')).auth_mode;
  } catch (reason) {
    error = failure(reason);
  }

  return (
    <main>
      <h1>Кабинет продавца 1sell</h1>
      {error && <p role="alert">{error}</p>}
      {token && <form action={logout}><button>Выйти</button></form>}
      {shops && <>
        <h2>Ваши магазины</h2>
        {shops.length ? <ul>{shops.map(({ tenant_id, name, role }) => (
          <li key={tenant_id}><Link href={shopHref(tenant_id)}>{name}</Link> · {role === 'owner' ? 'Владелец' : 'Сотрудник'}</li>
        ))}</ul> : <p>У вашей учётной записи пока нет доступа к магазинам.</p>}
        <h2>Принять приглашение</h2>
        <ActionForm action={acceptInvitation} submit="Принять">
          <label>Идентификатор магазина <input name="tenant" required maxLength={128} /></label>
          <label>Токен приглашения <input type="password" name="invitation" required minLength={43} maxLength={43} autoComplete="off" /></label>
        </ActionForm>
      </>}
      {(mode === 'otp' || mode === 'otp+password') && <>
        <h2>Вход по коду из письма</h2>
        <ActionForm action={emailCode.bind(null, 'send')} submit="Запросить код">
          <label>Почта <input type="email" name="email" autoComplete="email" required /></label>
        </ActionForm>
        <ActionForm action={login} submit="Войти по коду">
          <input type="hidden" name="mode" value="otp" />
          <label>Почта <input type="email" name="email" autoComplete="email" required /></label>
          <label>Код <input name="credential" inputMode="numeric" pattern="[0-9]{4}" autoComplete="one-time-code" required /></label>
        </ActionForm>
        <details>
          <summary>Подтвердить почту для приглашения</summary>
          <ActionForm action={emailCode.bind(null, 'confirm')} submit="Подтвердить почту">
            <label>Почта <input type="email" name="email" autoComplete="email" required /></label>
            <label>Код из письма <input name="code" inputMode="numeric" pattern="[0-9]{4}" required /></label>
          </ActionForm>
        </details>
      </>}
      {(mode === 'password' || mode === 'otp+password') && <>
        <h2>Вход по паролю</h2>
        <ActionForm action={login} submit="Войти по паролю">
          <input type="hidden" name="mode" value="password" />
          <label>Почта <input type="email" name="email" autoComplete="email" required /></label>
          <label>Пароль <input type="password" name="credential" autoComplete="current-password" required /></label>
        </ActionForm>
      </>}
    </main>
  );
}
