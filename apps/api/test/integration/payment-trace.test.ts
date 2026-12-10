import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, boot, buy, connectDevice, type Ctx, device, manualClock, pay } from './helpers.js';

interface Line {
  title: string;
  barrier: string | null;
  tone: string;
}

describe('Rayos X de una compra (iteración 9)', () => {
  let ctx: Ctx;
  let base: string;
  beforeEach(async () => {
    ctx = boot();
    base = await ctx.listen();
  });
  afterEach(() => {
    ctx.close();
  });

  const trace = (ref: string) =>
    request(ctx.app).get(`/api/admin/trace/${ref}`).set('Authorization', `Bearer ${ADMIN}`);

  it('tres avisos del banco → un pago, una orden, un encendido; cada barrera a la vista', async () => {
    const printer = await connectDevice(base, 'imprime', ctx.token('imprime'));
    const { purchase } = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).body;
    await pay(ctx.app, purchase.id, { deliveries: 3 });
    const command = await printer.next(1);
    const dev = device(ctx.app, ctx.token('imprime'));
    await dev.ack('imprime', command.id);
    await dev.report('imprime', command.activationId);

    // Se busca con la referencia que trae la persona en su recibo.
    const res = await trace(purchase.numRef);
    expect(res.status).toBe(200);
    expect(res.body.purchase).toMatchObject({ id: purchase.id, stationName: 'Imprime al pagar' });
    expect(res.body.summary).toMatchObject({ deliveries: 3, blocked: 2, commands: 1, starts: 1 });
    expect(res.body.summary.bankToServerMs).toBeGreaterThanOrEqual(0);
    const lines = res.body.lines as Line[];
    expect(lines.map((l) => l.title)).toEqual([
      'Cobro CoDi generado',
      'Llegó el aviso del banco',
      'Pey confirmó el cargo',
      'Pago aplicado',
      'Activación creada',
      'Orden en la bandeja de salida',
      'Aviso repetido descartado',
      'Aviso repetido descartado',
      'La máquina confirmó y encendió',
      '¡Listo!',
    ]);
    expect(lines.filter((l) => l.tone === 'blocked').map((l) => l.barrier)).toEqual([
      'Bandeja de entrada',
      'Bandeja de entrada',
    ]);
    printer.close();
  });

  it('si el aviso nunca llega, la conciliación queda en el diario', async () => {
    const printer = await connectDevice(base, 'imprime', ctx.token('imprime'));
    const { purchase } = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).body;
    await pay(ctx.app, purchase.id, { deliveries: 0 });
    await request(ctx.app).post('/api/ops/reconcile').set('Authorization', `Bearer ${ADMIN}`);
    const lines = (await trace(purchase.id)).body.lines as Line[];
    expect(lines.map((l) => l.title)).toContain('Conciliación: Prende preguntó a Pey');
    expect(lines.map((l) => l.title)).toContain('Pago aplicado');
    printer.close();
  });

  it('es solo del operador; una referencia desconocida da 404', async () => {
    expect((await request(ctx.app).get('/api/admin/trace/123')).status).toBe(401);
    expect((await trace('9999999')).status).toBe(404);
  });
});

describe('Avisos con firma inválida (iteración 10)', () => {
  it('se rechazan con 401 y quedan en el diagnóstico para la prueba de $1', async () => {
    const ctx = boot();
    const res = await request(ctx.app)
      .post('/webhooks/pey')
      .set({
        'content-type': 'application/json',
        'webhook-id': 'msg_falso',
        'webhook-timestamp': String(Math.floor(Date.now() / 1000)),
        'webhook-signature': 'v1,Zmlyb2EgZmFsc2E=',
      })
      .send('{"type":"codi.qr.payment_received"}');
    expect(res.status).toBe(401);
    const diag = await request(ctx.app).get('/api/ops/payments').set('Authorization', `Bearer ${ADMIN}`);
    expect(diag.body.rejected).toHaveLength(1);
    expect(diag.body.rejected[0].reason).toMatch(/ninguna firma coincide/);
    const pre = await request(ctx.app).get('/api/admin/preflight').set('Authorization', `Bearer ${ADMIN}`);
    expect(pre.body).toMatchObject({ mode: 'simulator', ready: false });
    expect(pre.body.checks.find((c: { id: string }) => c.id === 'signatures').status).toBe('bad');
    ctx.close();
  });
});

describe('Retención del diario (iteración 12)', () => {
  it('borra lo vencido y conserva lo reciente', async () => {
    const clock = manualClock();
    const ctx = boot({ TRACE_RETENTION_DAYS: '30', REQUIRE_ONLINE_DEVICE: 'false' }, clock);
    const old = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).body.purchase;
    clock.advance(31 * 86_400_000);
    const recent = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).body.purchase;
    expect(ctx.purgeTrace()).toBe(1);
    const lines = async (id: string) =>
      (await request(ctx.app).get(`/api/admin/trace/${id}`).set('Authorization', `Bearer ${ADMIN}`)).body
        .lines;
    expect(await lines(old.id)).toEqual([]);
    expect(await lines(recent.id)).toHaveLength(1);
    ctx.close();
  });
});
