import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function load(path, imports) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function('require', 'exports', outputText)(name => {
    assert.ok(Object.hasOwn(imports, name), name);
    return imports[name];
  }, exports);
  return exports;
}

const form = fields => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

test('seller BFF enforces the shop boundary and minimizes PSP and export requests', async t => {
  const calls = [];
  let reply;
  let cookie;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname + new URL(url).search;
    assert.equal(options.cache, 'no-store');
    calls.push([options.method, path, options.body, options.headers.get('Authorization')]);
    return reply(path);
  });
  const previous = process.env.CORE_BASE_URL;
  process.env.CORE_BASE_URL = 'https://core.example';
  t.after(() => {
    if (previous === undefined) delete process.env.CORE_BASE_URL;
    else process.env.CORE_BASE_URL = previous;
  });

  const headers = { cookies: async () => ({
    get: () => cookie && { value: cookie.value },
    set: (name, value, options) => { cookie = { name, value, options }; },
  }) };
  const core = await load('../src/app/core.ts', { 'next/headers': headers });
  const actions = await load('../src/app/actions.ts', {
    './core': core,
    'next/headers': headers,
    'next/cache': { revalidatePath() {} },
    'next/navigation': { redirect(path) { throw new Error(`redirect ${path}`); } },
  });
  const download = await load('../src/app/shops/[tenant]/export/route.ts', { '../../../core': core });
  const prefix = '/api/v1/seller/shops';
  const shop = { tenant_id: 'a', name: 'A', role: 'owner' };

  reply = path => {
    if (path === '/api/v1/auth/login') {
      return Response.json({ access_token: 'synthetic', expires_in: 90, refresh_token: 'discarded' });
    }
    if (path === prefix) return Response.json([shop]);
    return new Response(null, { status: 403 });
  };

  const credentials = form({ email: 'owner@example.com', mode: 'password', credential: 'synthetic' });
  assert.equal((await actions.login({}, credentials)).message, 'Доступ запрещён.');
  assert.equal(cookie, undefined);
  assert.deepEqual(calls.map(call => call[1]), ['/api/v1/auth/login', prefix, `${prefix}/a/access`]);

  reply = path => {
    if (path === `${prefix}/a/access`) return Response.json(shop);
    if (path === `${prefix}/a/access?operation=catalog.write`) return Response.json(shop);
    if (path === `${prefix}/a/catalog`) return Response.json({});
    if (path === `${prefix}/a/catalog/photo`) return Response.json({ url: '/media/photo.webp' });
    if (path === `${prefix}/a/access?operation=integrations.manage`) return Response.json(shop);
    if (path === `${prefix}/a/access?operation=sale.manage`) return Response.json(shop);
    if (path === `${prefix}/a/sale-terms`) return Response.json({ version: 'v2' });
    if (path === `${prefix}/a/payment-profile/check`) return Response.json({ provider: 'dev' });
    if (path === `${prefix}/a/access?operation=data.export`) return Response.json(shop);
    if (path === `${prefix}/a/orders/export?limit=50&offset=0`) return Response.json({ orders: [{ id: 'a-order' }], next_offset: null });
    if (path.startsWith(`${prefix}/b/`)) return new Response(null, { status: 403 });
    if (path === prefix) return Response.json([shop]);
    return Response.json({ access_token: 'synthetic', expires_in: 90 });
  };

  await assert.rejects(actions.login({}, credentials), /redirect \/shops\/a/);
  assert.equal(cookie.value, 'synthetic');
  assert.equal(cookie.options.httpOnly, true);
  assert.equal(cookie.options.maxAge, 90);

  const update = form({ external_id: 'item', title: 'new title' });
  assert.equal((await actions.changeShop('b', 'product', {}, update)).message, 'Доступ запрещён.');
  assert.equal(calls.at(-1)[1], `${prefix}/b/access?operation=catalog.write`);

  assert.equal((await actions.changeShop('a', 'product', {}, update)).message, 'Изменения сохранены.');
  assert.deepEqual(JSON.parse(calls.at(-1)[2]), { external_id: 'item', title: 'new title' });
  const variant = form({ external_id: 'item', title: 'new title', sku: 'SHOP-SKU', price: '2490,50', stock: '0' });
  assert.equal((await actions.changeShop('a', 'product', {}, variant)).message, 'Изменения сохранены.');
  assert.deepEqual(JSON.parse(calls.at(-1)[2]), {
    external_id: 'item', title: 'new title', offer: { sku: 'SHOP-SKU', price: '2490.50', stock: 0 },
  });
  variant.delete('stock');
  assert.equal((await actions.changeShop('a', 'product', {}, variant)).message, 'Проверьте введённые данные.');
  assert.equal(calls.at(-1)[1], `${prefix}/a/access?operation=catalog.write`);

  const photo = new File(['synthetic'], 'photo.png', { type: 'image/png' });
  const upload = form({ external_id: 'item', photo, unrelated: 'discarded' });
  assert.equal((await actions.changeShop('b', 'photo', {}, upload)).message, 'Доступ запрещён.');
  assert.equal(calls.at(-1)[1], `${prefix}/b/access?operation=catalog.write`);
  assert.equal((await actions.changeShop('a', 'photo', {}, upload)).message, 'Обложка сохранена.');
  const [method, path, body, authorization] = calls.at(-1);
  assert.deepEqual([method, path, authorization], ['POST', `${prefix}/a/catalog/photo`, 'Bearer synthetic']);
  assert.deepEqual([...body.keys()], ['external_id', 'photo']);
  assert.equal(body.get('photo').name, 'photo.png');

  const terms = form({
    version: 'v1', seller_name: 'Тестовый продавец', inn: '7700000000', registration_number: '1000000000000',
    seller_address: 'Улица, 1', seller_email: 'seller@example.com', offer_url: 'https://example.com/offer',
    payment_url: 'https://example.com/payment', delivery_url: 'https://example.com/delivery',
    returns_url: 'https://example.com/returns', delivery_enabled: 'on', delivery_fee: '250,50',
    delivery_description: 'По городу', pickup_enabled: 'on', pickup_address: 'Пункт выдачи, 2',
  });
  assert.equal((await actions.changeShop('b', 'sale', {}, terms)).message, 'Доступ запрещён.');
  assert.equal(calls.at(-1)[1], `${prefix}/b/access?operation=sale.manage`);
  assert.equal((await actions.changeShop('a', 'sale', {}, terms)).message, 'Условия продажи опубликованы.');
  const [saleMethod, salePath, saleBody, saleAuth] = calls.at(-1);
  assert.deepEqual([saleMethod, salePath, saleAuth], ['PUT', `${prefix}/a/sale-terms`, 'Bearer synthetic']);
  const { expected_version, settings } = JSON.parse(saleBody);
  assert.equal(expected_version, 'v1');
  assert.equal(settings.documents.offer, 'https://example.com/offer');
  assert.deepEqual(settings.shipping, { delivery: { fee: '250.50', description: 'По городу' }, pickup: 'Пункт выдачи, 2' });

  const wrongProfile = form({ profile: 'unrecognized' });
  assert.equal((await actions.changeShop('a', 'psp', {}, wrongProfile)).message, 'Проверьте введённые данные.');
  assert.equal(calls.at(-1)[1], `${prefix}/a/access?operation=integrations.manage`);

  const profile = form({ profile: 'configured-test', secret: 'must never be forwarded' });
  assert.deepEqual(await actions.changeShop('a', 'psp', {}, profile), { message: 'dev' });
  assert.deepEqual(calls.at(-1), ['POST', `${prefix}/a/payment-profile/check`, undefined, 'Bearer synthetic']);

  const request = new Request('https://cabinet.example/shops/a/export');
  const exported = await download.GET(request, { params: Promise.resolve({ tenant: 'a' }) });
  assert.match(exported.headers.get('Content-Disposition'), /^attachment/);
  assert.equal(exported.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await exported.json(), { orders: [{ id: 'a-order' }], next_offset: null });

  const denied = await download.GET(request, { params: Promise.resolve({ tenant: 'b' }) });
  assert.equal(denied.status, 403);
  assert.equal(calls.at(-1)[1], `${prefix}/b/access?operation=data.export`);
});
