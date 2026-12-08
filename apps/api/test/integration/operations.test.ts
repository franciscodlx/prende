import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, boot, buy, connectDevice, type Ctx, device, pay, receipt } from './helpers.js';

const asAdmin = (r: request.Test) => r.set('Authorization', `Bearer ${ADMIN}`);

const copiadora = {
  name: 'Copiadora Biblioteca Ñuñoa',
  kind: 'print',
  place: 'Segundo piso',
  offers: [
    { label: '1 copia', price: 1, quantity: 1 },
    { label: '20 copias', price: 15.5, quantity: 20 },
  ],
};

describe('Operación sin código: catálogo editable, pausa y ventas', () => {
  let ctx: Ctx;
  let base: string;
  beforeEach(async () => {
    ctx = boot();
    base = await ctx.listen();
  });
  afterEach(() => {
    ctx.close();
  });

  it('da de alta una máquina: id desde el nombre, ofertas con la unidad de su tipo, y ya vende', async () => {
    const res = await asAdmin(request(ctx.app).post('/api/admin/stations')).send(copiadora);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      id: 'copiadora-biblioteca-nunoa',
      kind: 'print',
      paused: false,
      offers: [
        { label: '1 copia', price: 1, quantity: 1, grantText: '1 hoja' },
        { label: '20 copias', price: 15.5, priceText: '$15.50', grantText: '20 hojas' },
      ],
    });
    // Mismo nombre → otro id, no lo pisa.
    const again = await asAdmin(request(ctx.app).post('/api/admin/stations')).send(copiadora);
    expect(again.body.id).toBe('copiadora-biblioteca-nunoa-2');

    // La máquina nueva funciona de punta a punta con su token (derivado del id).
    const id = res.body.id as string;
    const machine = await connectDevice(base, id, ctx.token(id));
    const { purchase } = (await buy(ctx.app, { stationId: id, offerId: res.body.offers[1].id })).body;
    expect(purchase.amount).toBe(15.5);
    await pay(ctx.app, purchase.id);
    expect((await machine.next()).label).toBe('20 hojas');
    machine.close();
    expect(
      (await request(ctx.app).get('/api/stations')).body.stations.map((s: { id: string }) => s.id),
    ).toContain(id);
  });

  it('editar cambia nombre y precios, conserva id e ids de opciones, y no deja cambiar el tipo', async () => {
    const created = (await asAdmin(request(ctx.app).post('/api/admin/stations')).send(copiadora)).body;
    const kept = created.offers[0];
    const res = await asAdmin(request(ctx.app).put(`/api/admin/stations/${created.id}`)).send({
      ...copiadora,
      name: 'Copiadora renovada',
      offers: [{ id: kept.id, label: '1 copia', price: 2, quantity: 1 }],
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: created.id,
      name: 'Copiadora renovada',
      offers: [{ id: kept.id, price: 2 }],
    });

    const kind = await asAdmin(request(ctx.app).put(`/api/admin/stations/${created.id}`)).send({
      ...copiadora,
      kind: 'photo',
    });
    expect(kind.status).toBe(422);
    expect(kind.body.error.message).toMatch(/no se puede cambiar/);
  });

  it('valida en español y exige token de operador', async () => {
    const bad = await asAdmin(request(ctx.app).post('/api/admin/stations')).send({
      ...copiadora,
      offers: [{ label: 'x', price: 0.5, quantity: 1 }],
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toBe('El precio mínimo es $1 (CoDi)');
    const cents = await asAdmin(request(ctx.app).post('/api/admin/stations')).send({
      ...copiadora,
      offers: [{ label: 'x', price: 1.005, quantity: 1 }],
    });
    expect(cents.body.error.message).toBe('El precio admite hasta centavos');
    expect((await request(ctx.app).post('/api/admin/stations').send(copiadora)).status).toBe(401);
  });

  it('en pausa no vende (sin cobrar) pero acepta la recarga de un uso en curso', async () => {
    const washer = await connectDevice(base, 'lavadora-3', ctx.token('lavadora-3'));
    const { purchase } = (await buy(ctx.app, { stationId: 'lavadora-3', offerId: 'min-1' })).body;
    await pay(ctx.app, purchase.id);
    const cmd = await washer.next();
    await device(ctx.app, ctx.token('lavadora-3')).ack('lavadora-3', cmd.id);

    const paused = await asAdmin(request(ctx.app).post('/api/admin/stations/lavadora-3/pause')).send({
      paused: true,
    });
    expect(paused.body.paused).toBe(true);
    const refused = await buy(ctx.app, { stationId: 'lavadora-3', offerId: 'min-1' });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({ type: 'STATION_PAUSED' });

    const topUp = await buy(ctx.app, {
      stationId: 'lavadora-3',
      offerId: 'min-15',
      extendsActivationId: cmd.activationId,
    });
    expect(topUp.status).toBe(201);

    await asAdmin(request(ctx.app).post('/api/admin/stations/lavadora-3/pause')).send({ paused: false });
    expect((await buy(ctx.app, { stationId: 'lavadora-3', offerId: 'min-1' })).status).toBe(201);
    washer.close();
  });

  it('ventas del periodo por máquina: ingresos, fallas y pagos incompletos', async () => {
    const printer = await connectDevice(base, 'imprime', ctx.token('imprime'));
    const dev = device(ctx.app, ctx.token('imprime'));
    // 1) venta completa que se imprime
    const a = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).body.purchase;
    await pay(ctx.app, a.id);
    await dev.ack('imprime', (await printer.next(1)).id);
    // 2) venta que la máquina no pudo cumplir
    const b = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-1' })).body.purchase;
    await pay(ctx.app, b.id);
    await dev.ack('imprime', (await printer.next(2)).id, 'failed', 'sin papel');
    // 3) pago incompleto ($5 de $8)
    const c = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).body.purchase;
    await pay(ctx.app, c.id, { amount: 5 });
    expect((await receipt(ctx.app, c.id)).status).toBe('UNDERPAID');
    // 4) sin pagar: no cuenta
    await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-1' });

    const from = new Date(Date.now() - 3_600_000).toISOString();
    const to = new Date(Date.now() + 60_000).toISOString();
    const res = await asAdmin(request(ctx.app).get('/api/admin/sales').query({ from, to }));
    expect(res.status).toBe(200);
    const row = res.body.rows.find((r: { stationId: string }) => r.stationId === 'imprime');
    expect(row).toMatchObject({
      sales: 2,
      revenue: 9,
      revenueText: '$9.00',
      failed: 1,
      underpaid: 1,
      underpaidAmount: 5,
    });
    expect(res.body.rows).toHaveLength(5); // las demás máquinas en cero, también se listan
    expect(res.body.total).toMatchObject({ sales: 2, revenue: 9, failed: 1, underpaid: 1 });

    const earlier = await asAdmin(
      request(ctx.app)
        .get('/api/admin/sales')
        .query({ from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' }),
    );
    expect(earlier.body.total.sales).toBe(0);
    const backwards = await asAdmin(request(ctx.app).get('/api/admin/sales').query({ from: to, to: from }));
    expect(backwards.status).toBe(400);
    printer.close();
  });

  it('el catálogo sobrevive al reinicio (vive en la base) y se siembra solo una vez', async () => {
    const created = (await asAdmin(request(ctx.app).post('/api/admin/stations')).send(copiadora)).body;
    const before = (await request(ctx.app).get('/api/stations')).body.stations.length;
    // Sembrar otra vez (como al reiniciar) no duplica ni borra lo editado.
    const { StaticCatalog } = await import('../../src/infrastructure/catalog/catalog.js');
    (ctx.catalog as unknown as { seedIfEmpty: (s: unknown[]) => void }).seedIfEmpty(
      StaticCatalog.load().list(),
    );
    const after = (await request(ctx.app).get('/api/stations')).body.stations;
    expect(after).toHaveLength(before);
    expect(after.at(-1).id).toBe(created.id); // en orden de alta
  });
});
