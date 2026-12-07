import { checkAccess, core, CoreError, failure, offset, sellerToken, shopApi } from '../../../core';

export async function GET(request: Request, { params }: { params: Promise<{ tenant: string }> }) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
  try {
    const { tenant } = await params;
    const token = await sellerToken();
    await checkAccess(tenant, token, 'data.export');
    const page = offset(new URL(request.url).searchParams.get('offset') ?? undefined);
    const data = await core(`${shopApi(tenant)}/orders/export?limit=50&offset=${page}`, { token });
    return Response.json(data, {
      headers: { ...headers, 'Content-Disposition': `attachment; filename="orders-${page}.json"` },
    });
  } catch (error) {
    return Response.json({ error: failure(error) }, { headers, status: error instanceof CoreError ? error.status : 502 });
  }
}
