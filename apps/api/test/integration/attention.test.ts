import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, boot, buy, connectDevice, type Ctx, device, pay, receipt } from './helpers.js';

const asAdmin = (r: request.Test) => r.set('Authorization', `Bearer ${ADMIN}`);

describe('Atender fallas: quien pagó y la máquina no cumplió', () => {
  let ctx: Ctx;
  let base: string;
  beforeEach(async () => {
    ctx = boot();
    base = await ctx.listen();
  });
  afterEach(() => {
    ctx.close();
  });

  /** Compra pagada cuya primera orden la máquina rechaza («sin papel»). */
  async function failedPrint() {
    const printer = await connectDevice(base, 'imprime', ctx.token('imprime'));
    const { purchase } = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).body;
    await pay(ctx.app, purchase.id);
    const first = await printer.next(1);
    await device(ctx.app, ctx.token('imprime')).ack('imprime', first.id, 'failed', 'sin papel');
    return { printer, purchase, first };
  }

  const attention = async () => (await asAdmin(request(ctx.app).get('/api/admin/attention'))).body.items;

  it('reintentar: orden NUEVA a la máquina, sin cobro nuevo, y la persona recibe lo suyo', async () => {
    const { printer, purchase, first } = await failedPrint();
    const [item] = await attention();
    expect(item).toMatchObject({
      purchaseId: purchase.id,
      stationName: 'Imprime al pagar',
      grantText: '10 hojas',
      paid: 8,
      paidText: '$8.00',
      detail: 'sin papel',
      attempts: 1,
      canRetry: true,
      stationOnline: true,
    });

    expect(
      (await asAdmin(request(ctx.app).post(`/api/admin/activations/${item.activationId}/retry`))).status,
    ).toBe(204);
    const second = await printer.next(2);
    expect(second.id).not.toBe(first.id); // id nuevo: la máquina no lo descarta como repetido
    expect(second).toMatchObject({ action: 'activate', activationId: first.activationId, label: '10 hojas' });
    expect((await receipt(ctx.app, purchase.id)).activation).toMatchObject({ status: 'QUEUED', attempts: 2 });
    expect(await attention()).toEqual([]);

    const dev = device(ctx.app, ctx.token('imprime'));
    await dev.ack('imprime', second.id);
    await dev.report('imprime', second.activationId);
    expect((await receipt(ctx.app, purchase.id)).activation.status).toBe('DONE');
    // Reintentar algo que ya salió bien no se puede.
    const again = await asAdmin(request(ctx.app).post(`/api/admin/activations/${item.activationId}/retry`));
    expect(again.status).toBe(409);
    printer.close();
  });

  it('atender a mano: la nota llega al recibo y las ventas la cuentan como atendida', async () => {
    const { printer, purchase } = await failedPrint();
    const [item] = await attention();
    const short = await asAdmin(
      request(ctx.app).post(`/api/admin/activations/${item.activationId}/resolve`),
    ).send({ note: 'ok' });
    expect(short.status).toBe(400);
    expect(short.body.error.message).toMatch(/Devolví \$1 en efectivo/);

    const ok = await asAdmin(
      request(ctx.app).post(`/api/admin/activations/${item.activationId}/resolve`),
    ).send({
      note: 'Le devolví $8 en efectivo',
    });
    expect(ok.status).toBe(204);
    expect(await attention()).toEqual([]);
    const r = await receipt(ctx.app, purchase.id);
    expect(r.activation).toMatchObject({
      status: 'FAILED',
      resolution: { note: 'Le devolví $8 en efectivo' },
    });

    const from = new Date(Date.now() - 3_600_000).toISOString();
    const to = new Date(Date.now() + 60_000).toISOString();
    const sales = (await asAdmin(request(ctx.app).get('/api/admin/sales').query({ from, to }))).body;
    expect(sales.total).toMatchObject({ failed: 0, resolved: 1 });
    printer.close();
  });

  it('a la tercera falla ya no se reintenta: se atiende a mano', async () => {
    const { printer, first } = await failedPrint();
    const dev = device(ctx.app, ctx.token('imprime'));
    for (const n of [2, 3]) {
      await asAdmin(request(ctx.app).post(`/api/admin/activations/${first.activationId}/retry`));
      await dev.ack('imprime', (await printer.next(n)).id, 'failed', 'atasco');
    }
    const [item] = await attention();
    expect(item).toMatchObject({ attempts: 3, canRetry: false, detail: 'atasco' });
    const res = await asAdmin(request(ctx.app).post(`/api/admin/activations/${first.activationId}/retry`));
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/3 veces/);
    printer.close();
  });

  it('solo el operador', async () => {
    expect((await request(ctx.app).get('/api/admin/attention')).status).toBe(401);
    expect((await request(ctx.app).post('/api/admin/activations/x/retry')).status).toBe(401);
    expect((await asAdmin(request(ctx.app).post('/api/admin/activations/no-existe/retry'))).status).toBe(404);
  });
});
