import Link from 'next/link';
import { ActionForm } from '../../action-form';
import { changeShop, logout } from '../../actions';
import { checkAccess, core, failure, offset, sellerToken, shopApi, shopHref } from '../../core';

type Product = { id: string; external_id: string; title: string };
type Order = { id: string; status: string; total: string | number; channel: string; created_at: string; shipping: unknown };
type Staff = { user_id: number; email: string; revoked_at: string | null };
type HostingPeriodStatus = 'unpaid' | 'scheduled' | 'active' | 'expired';
type HostingInvoice = {
  external_number: string; plan: string; amount_kopecks: string;
  period_start: string; period_end: string; period_status: HostingPeriodStatus;
};
type Hosting = {
  plan: string; orders_count: number; agent_orders_count: number; orders_limit: number | null;
  sku_count: number; sku_limit: number | null; period_end: string | null; invoices?: HostingInvoice[];
};
type PublishedSaleTerms = {
  version: string | null;
  document_url: string | null;
  settings: null | {
    seller: { name: string; inn: string; registrationNumber: string; address: string; email: string };
    documents: { offer: string; payment: string; delivery: string; returns: string };
    shipping: { delivery: { fee: string; description: string | null } | null; pickup: string | null };
  };
};

const pageSize = 50;
const nextStatus: Record<string, string> = { paid: 'packed', packed: 'shipped', shipped: 'delivered' };
const statusLabel: Record<string, string> = {
  paid: 'Оплачен', packed: 'Упакован', shipped: 'Отправлен', delivered: 'Доставлен',
};
const planLabels: Record<string, string> = { free: 'Free', pro: 'Pro', enterprise: 'Enterprise' };
const periodLabels: Record<HostingPeriodStatus, string> = {
  unpaid: 'Ожидает оплаты', scheduled: 'Оплачен, начнётся позже', active: 'Действует', expired: 'Завершён',
};
const hostingDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });
const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });

function invoiceAmount(kopecks: string) {
  const amount = BigInt(kopecks);
  const fractional = (amount % 100n).toString().padStart(2, '0');
  return rubles.formatToParts(amount / 100n).map(part => part.type === 'fraction' ? fractional : part.value).join('');
}

export default async function ShopPage({ params, searchParams }: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ catalog?: string; orders?: string }>;
}) {
  const { tenant } = await params;
  const query = await searchParams;

  async function loadShop() {
    const token = await sellerToken();
    const shop = await checkAccess(tenant, token);
    const allowed = (operation: string) => shop.operations.includes(operation);
    async function read<T>(operation: string, path: string) {
      if (!allowed(operation)) return undefined;
      try {
        return { data: await core<T>(shopApi(tenant) + path, { token }) };
      } catch (error) {
        return { error: failure(error) };
      }
    }
    const [products, orders, staff, domains, hosting, sale] = await Promise.all([
      read<Product[]>('catalog.read', `/catalog?limit=${pageSize}&offset=${offset(query.catalog)}`),
      read<Order[]>('orders.read', `/orders?limit=${pageSize}&offset=${offset(query.orders)}`),
      read<Staff[]>('staff.manage', '/staff'),
      read<string[]>('domains.manage', '/domains'),
      read<Hosting>('billing.manage', '/hosting'),
      read<PublishedSaleTerms>('sale.manage', '/sale-terms'),
    ]);
    return { shop, allowed, products, orders, staff, domains, hosting, sale };
  }

  const result = await loadShop().catch((error: unknown) => ({ error: failure(error) }));
  if ('error' in result) return <main><Link href="/">Магазины и вход</Link><p role="alert">{result.error}</p></main>;
  const { shop, allowed, products, orders, staff, domains, hosting, sale } = result;
  const settings = sale?.data?.settings;

  function pagination(section: 'catalog' | 'orders', count: number) {
    const current = offset(query[section]);
    function href(target: number) {
      const params = new URLSearchParams({ catalog: String(offset(query.catalog)), orders: String(offset(query.orders)) });
      params.set(section, String(target));
      return `${shopHref(tenant)}?${params}#${section}`;
    }
    return <nav aria-label={section === 'catalog' ? 'Страницы каталога' : 'Страницы заказов'}>
      {current > 0 && <Link href={href(Math.max(0, current - pageSize))}>Предыдущая</Link>}
      {count === pageSize && <Link href={href(current + pageSize)}>Следующая</Link>}
    </nav>;
  }

  const editProduct = changeShop.bind(null, tenant, 'product');
  const uploadPhoto = changeShop.bind(null, tenant, 'photo');
  return (
    <main>
      <nav><Link href="/">Мои магазины</Link><form action={logout}><button>Выйти</button></form></nav>
      <h1>{shop.name}</h1>
      <p>{shop.role === 'owner' ? 'Владелец' : 'Сотрудник'} · {shop.tenant_id}</p>

      {sale && <section id="sale">
        <h2>Доставка и условия продажи</h2>
        {sale.error && <p role="alert">{sale.error}</p>}
        {sale.data && <>
          <p>{sale.data.version ? <>Действующая редакция <code>{sale.data.version}</code></> : 'Условия ещё не опубликованы.'}</p>
          <ActionForm action={changeShop.bind(null, tenant, 'sale')} submit="Опубликовать условия продажи">
            <input type="hidden" name="version" value={sale.data.version ?? ''} readOnly />
            <fieldset>
              <legend>Продавец</legend>
              <label>Наименование <input name="seller_name" required maxLength={200} defaultValue={settings?.seller.name} /></label>
              <label>ИНН <input name="inn" inputMode="numeric" required maxLength={12} defaultValue={settings?.seller.inn} /></label>
              <label>ОГРН или ОГРНИП <input name="registration_number" inputMode="numeric" required maxLength={15} defaultValue={settings?.seller.registrationNumber} /></label>
              <label>Адрес продавца <input name="seller_address" required maxLength={512} defaultValue={settings?.seller.address} /></label>
              <label>Почта продавца <input name="seller_email" type="email" required maxLength={254} defaultValue={settings?.seller.email} /></label>
            </fieldset>
            <fieldset>
              <legend>Документы</legend>
              <label>Ссылка на оферту <input name="offer_url" type="url" required maxLength={2083} defaultValue={settings?.documents.offer ?? sale.data.document_url ?? ''} /></label>
              <label>Ссылка на условия оплаты <input name="payment_url" type="url" required maxLength={2083} defaultValue={settings?.documents.payment} /></label>
              <label>Ссылка на условия доставки <input name="delivery_url" type="url" required maxLength={2083} defaultValue={settings?.documents.delivery} /></label>
              <label>Ссылка на условия возврата <input name="returns_url" type="url" required maxLength={2083} defaultValue={settings?.documents.returns} /></label>
            </fieldset>
            <fieldset>
              <legend>Способы получения</legend>
              <label><input name="delivery_enabled" type="checkbox" defaultChecked={Boolean(settings?.shipping.delivery)} /> Доставка по адресу</label>
              <label>Стоимость доставки в рублях <input name="delivery_fee" inputMode="decimal" maxLength={11} defaultValue={settings?.shipping.delivery?.fee ?? '0'} /></label>
              <label>Зона и сроки доставки <textarea name="delivery_description" maxLength={512} defaultValue={settings?.shipping.delivery?.description ?? ''} /></label>
              <label><input name="pickup_enabled" type="checkbox" defaultChecked={Boolean(settings?.shipping.pickup)} /> Самовывоз</label>
              <label>Адрес самовывоза <input name="pickup_address" maxLength={512} defaultValue={settings?.shipping.pickup ?? ''} /></label>
            </fieldset>
          </ActionForm>
        </>}
      </section>}

      {products && <section id="catalog">
        <h2>Каталог</h2>
        {products.error && <p role="alert">{products.error}</p>}
        {products.data?.length === 0 && <p>На этой странице нет товаров.</p>}
        {products.data?.map(product => <details key={product.id}>
          <summary>{product.title} · {product.external_id}</summary>
          {allowed('catalog.write') && <>
            <ActionForm action={editProduct} submit="Сохранить название">
              <input type="hidden" name="external_id" value={product.external_id} />
              <label>Название <input name="title" defaultValue={product.title} required maxLength={255} /></label>
            </ActionForm>
            <ActionForm action={uploadPhoto} submit="Сохранить обложку">
              <input type="hidden" name="external_id" value={product.external_id} />
              <label>Фото обложки <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required /></label>
              <small>JPEG, PNG или WebP, до 900 КБ</small>
            </ActionForm>
          </>}
        </details>)}
        {pagination('catalog', products.data?.length ?? 0)}
        {allowed('catalog.write') && <details>
          <summary>Добавить товар или обновить по внешнему ID</summary>
          <ActionForm action={editProduct} submit="Сохранить товар">
            <label>Внешний ID <input name="external_id" required maxLength={128} /></label>
            <label>Название <input name="title" required maxLength={255} /></label>
            <fieldset>
              <legend>Вариант для продажи</legend>
              <p>Заполните три поля, чтобы сразу опубликовать предложение.</p>
              <label>SKU <input name="sku" maxLength={128} /></label>
              <label>Цена в рублях <input name="price" inputMode="decimal" maxLength={13} /></label>
              <label>Остаток, шт. <input name="stock" inputMode="numeric" maxLength={9} /></label>
            </fieldset>
          </ActionForm>
        </details>}
      </section>}

      {orders && <section id="orders">
        <h2>Заказы</h2>
        {orders.error && <p role="alert">{orders.error}</p>}
        {orders.data?.length === 0 && <p>На этой странице нет заказов.</p>}
        {orders.data?.map(order => <details key={order.id}>
          <summary>{order.id} · {statusLabel[order.status] ?? order.status} · {order.total}</summary>
          <p>Канал {order.channel} · {order.created_at}</p>
          {order.shipping != null && <details><summary>Данные доставки</summary><pre>{JSON.stringify(order.shipping, null, 2)}</pre></details>}
          {allowed('orders.write') && nextStatus[order.status] && <ActionForm
            action={changeShop.bind(null, tenant, 'fulfillment')}
            submit={`Отметить «${statusLabel[nextStatus[order.status]]}»`}
          >
            <input type="hidden" name="order" value={order.id} />
            <input type="hidden" name="status" value={nextStatus[order.status]} />
          </ActionForm>}
        </details>)}
        {pagination('orders', orders.data?.length ?? 0)}
        {allowed('data.export') && <a href={`${shopHref(tenant)}/export?offset=${offset(query.orders)}`}>
          Скачать заказы этой страницы в JSON
        </a>}
      </section>}

      {staff && <section>
        <h2>Сотрудники</h2>
        {staff.error && <p role="alert">{staff.error}</p>}
        {staff.data?.map(member => <div key={member.email}>
          <p>{member.email}{member.revoked_at && ' · Доступ отозван'}</p>
          {!member.revoked_at && Number.isSafeInteger(member.user_id) && <ActionForm action={changeShop.bind(null, tenant, 'revoke')} submit="Отозвать доступ">
            <input type="hidden" name="user" value={member.user_id} />
          </ActionForm>}
        </div>)}
        <p>Передайте токен и идентификатор магазина приглашённому сотруднику по закрытому каналу.</p>
        <ActionForm action={changeShop.bind(null, tenant, 'invite')} submit="Создать приглашение">
          <label>Почта сотрудника <input type="email" name="email" required /></label>
        </ActionForm>
      </section>}

      {domains && <section>
        <h2>Проверенные домены</h2>
        {domains.error && <p role="alert">{domains.error}</p>}
        {domains.data && (domains.data.length ? <ul>{domains.data.map(domain => <li key={domain}>{domain}</li>)}</ul> : <p>Проверенных доменов пока нет.</p>)}
        <p>Проверку владения и привязку домена выполняет оператор.</p>
      </section>}

      {allowed('integrations.manage') && <section>
        <h2>Платёжное подключение</h2>
        <ActionForm action={changeShop.bind(null, tenant, 'psp')} submit="Проверить подключение">
          <label>Настройка <select name="profile" defaultValue="configured-test">
            <option value="configured-test">Тестовый профиль магазина</option>
          </select></label>
        </ActionForm>
      </section>}

      {hosting && <section id="hosting">
        <h2>Тариф</h2>
        {hosting.error && <p role="alert">{hosting.error}</p>}
        {hosting.data && <>
          <dl>
            <dt>План</dt><dd>{planLabels[hosting.data.plan] ?? hosting.data.plan}</dd>
            <dt>Заказы за месяц</dt><dd>{hosting.data.orders_count} / {hosting.data.orders_limit ?? 'без лимита'}</dd>
            <dt>Заказы через агента за месяц</dt><dd>{hosting.data.agent_orders_count}</dd>
            <dt>SKU</dt><dd>{hosting.data.sku_count} / {hosting.data.sku_limit ?? 'без лимита'}</dd>
            <dt>Конец оплаченного периода</dt>
            <dd>{hosting.data.period_end
              ? <time dateTime={hosting.data.period_end}>{hostingDate.format(new Date(hosting.data.period_end))} UTC</time>
              : '—'}</dd>
          </dl>
          {hosting.data.invoices && <>
            <h3 id="hosting-invoices">Счета за хостинг</h3>
            {hosting.data.invoices.length === 0 ? <p>Счетов пока нет.</p> : (
              <div className="table-scroll" role="region" aria-labelledby="hosting-invoices" tabIndex={0}>
                <table aria-labelledby="hosting-invoices">
                  <thead><tr>
                    <th scope="col">Номер</th><th scope="col">План</th><th scope="col">Сумма</th>
                    <th scope="col">Период (UTC)</th><th scope="col">Статус</th>
                  </tr></thead>
                  <tbody>{hosting.data.invoices.map(invoice => (
                    <tr key={invoice.external_number}>
                      <th scope="row">{invoice.external_number}</th>
                      <td>{planLabels[invoice.plan] ?? invoice.plan}</td>
                      <td>{invoiceAmount(invoice.amount_kopecks)}</td>
                      <td>
                        <time dateTime={invoice.period_start}>{hostingDate.format(new Date(invoice.period_start))}</time>
                        {' — '}
                        <time dateTime={invoice.period_end}>{hostingDate.format(new Date(invoice.period_end))}</time>
                      </td>
                      <td>{periodLabels[invoice.period_status]}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </>}
        </>}
        <p>Изменения оплаченного тарифа оформляет оператор.</p>
      </section>}
    </main>
  );
}
