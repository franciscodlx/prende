import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, boot, buy, connectDevice, type Ctx, device, pay, receipt } from './helpers.js';

describe('Pago CoDi → la máquina se enciende sola', () => {
  let ctx: Ctx;
  let base: string;
  beforeEach(async () => {
    ctx = boot();
    base = await ctx.listen();
  });
  afterEach(() => {
    ctx.close();
  });

  it('imprime al pagar: un pago, tres entregas del mismo webhook, UNA sola impresión', async () => {
    const printer = await connectDevice(base, 'imprime', ctx.token('imprime'));
    const res = await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' });
    expect(res.status).toBe(201);
    const { purchase, receiptUrl } = res.body;
    expect(receiptUrl).toBe(`https://prende.test/r/${purchase.id}`);
    expect(purchase).toMatchObject({ status: 'AWAITING_PAYMENT', amount: 8, grantText: '10 hojas' });
    expect(purchase.qrString).toContain('TYP');

    const paid = await pay(ctx.app, purchase.id, { deliveries: 3 });
    expect(paid.body.statuses).toEqual([200, 200, 200]);

    const command = await printer.next();
    expect(command).toMatchObject({ action: 'activate', kind: 'print', label: '10 hojas' });
    await new Promise((r) => setTimeout(r, 100));
    expect(printer.commands).toHaveLength(1);

    let r = await receipt(ctx.app, purchase.id);
    expect(r).toMatchObject({ status: 'PAID', qrString: null, activation: { status: 'QUEUED' } });

    const dev = device(ctx.app, ctx.token('imprime'));
    expect((await dev.ack('imprime', command.id)).body).toEqual({ duplicate: false });
    expect((await dev.ack('imprime', command.id)).body).toEqual({ duplicate: true });
    expect((await receipt(ctx.app, purchase.id)).activation.status).toBe('RUNNING');

    expect((await dev.report('imprime', command.activationId)).status).toBe(204);
    r = await receipt(ctx.app, purchase.id);
    expect(r.activation.status).toBe('DONE');

    const board = await request(ctx.app)
      .get('/api/admin/activations')
      .set('Authorization', `Bearer ${ADMIN}`);
    expect(board.body.activations).toHaveLength(1);
    const ops = await request(ctx.app).get('/api/ops/payments').set('Authorization', `Bearer ${ADMIN}`);
    expect(ops.body.deliveries).toHaveLength(1);
    expect(ops.body.deliveries[0].outcome).toBe('applied');
    printer.close();
  });

  it('no cobra si la máquina está desconectada', async () => {
    const res = await buy(ctx.app, { stationId: 'retratos', offerId: 'tira-4' });
    expect(res.status).toBe(409);
    expect(res.body.error.type).toBe('STATION_OFFLINE');
    const station = await request(ctx.app).get('/api/stations/retratos');
    expect(station.body.online).toBe(false);
  });

  it('el tiempo de uso se recarga mientras corre y la máquina recibe la nueva hora de fin', async () => {
    const washer = await connectDevice(base, 'lavadora-3', ctx.token('lavadora-3'));
    const dev = device(ctx.app, ctx.token('lavadora-3'));
    const first = (await buy(ctx.app, { stationId: 'lavadora-3', offerId: 'min-15' })).body.purchase;
    await pay(ctx.app, first.id);
    const activate = await washer.next();
    await dev.ack('lavadora-3', activate.id);
    const running = (await receipt(ctx.app, first.id)).activation;
    expect(running).toMatchObject({ status: 'RUNNING', canExtend: true });
    expect(running.remainingSeconds).toBeGreaterThan(14 * 60);

    const topUp = await buy(ctx.app, {
      stationId: 'lavadora-3',
      offerId: 'min-30',
      extendsActivationId: running.id,
    });
    expect(topUp.status).toBe(201);
    await pay(ctx.app, topUp.body.purchase.id);
    const extend = await washer.next(2);
    expect(extend).toMatchObject({ action: 'extend', activationId: running.id, label: '30 minutos' });
    expect(new Date(extend.endsAt!).getTime() - new Date(running.endsAt).getTime()).toBe(30 * 60_000);

    const topUpReceipt = await receipt(ctx.app, topUp.body.purchase.id);
    expect(topUpReceipt.activation).toMatchObject({ id: running.id, grantText: '45 minutos' });

    await dev.report('lavadora-3', running.id);
    const late = await buy(ctx.app, {
      stationId: 'lavadora-3',
      offerId: 'min-15',
      extendsActivationId: running.id,
    });
    expect(late.status).toBe(409);
    expect(late.body.error.type).toBe('NOT_EXTENDABLE');
    washer.close();
  });

  it('acceso por sesión: el recibo trae el código y la entrada lo valida', async () => {
    const res = await buy(ctx.app, { stationId: 'cowork', offerId: 'pase-5' });
    expect(res.status).toBe(201); // un pase no necesita máquina conectada para venderse
    await pay(ctx.app, res.body.purchase.id);
    const { activation } = await receipt(ctx.app, res.body.purchase.id);
    expect(activation).toMatchObject({ status: 'RUNNING', remaining: 5 });
    expect(activation.accessCode).toMatch(/^\d{6}$/);

    const gate = device(ctx.app, ctx.token('cowork'));
    expect((await gate.redeem('cowork', activation.accessCode)).body).toEqual({ remaining: 4 });
    const wrong = activation.accessCode === '000000' ? '111111' : '000000';
    expect((await gate.redeem('cowork', wrong)).status).toBe(403);

    // El token de otra estación no abre esta puerta.
    const intruder = device(ctx.app, ctx.token('imprime'));
    expect((await intruder.redeem('cowork', activation.accessCode)).status).toBe(401);

    // El tablero del operador nunca muestra códigos.
    const board = await request(ctx.app)
      .get('/api/admin/activations')
      .set('Authorization', `Bearer ${ADMIN}`);
    expect(board.body.activations[0].accessCode).toBeNull();
  });

  it('un pago incompleto no enciende nada', async () => {
    const printer = await connectDevice(base, 'imprime', ctx.token('imprime'));
    const { purchase } = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).body;
    await pay(ctx.app, purchase.id, { amount: 5 });
    const r = await receipt(ctx.app, purchase.id);
    expect(r).toMatchObject({ status: 'UNDERPAID', activation: null });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(printer.commands).toHaveLength(0);
    printer.close();
  });

  it('el casillero recibe la orden al reconectar si se pagó mientras se caía la red', async () => {
    const locker = await connectDevice(base, 'casillero-a', ctx.token('casillero-a'));
    const { purchase } = (await buy(ctx.app, { stationId: 'casillero-a', offerId: 'recoger' })).body;
    locker.close(); // se cae la red justo después del cobro
    await new Promise((resolve) => setTimeout(resolve, 50));
    await pay(ctx.app, purchase.id);

    const again = await connectDevice(base, 'casillero-a', ctx.token('casillero-a'));
    const command = await again.next();
    expect(command).toMatchObject({ action: 'activate', kind: 'locker', label: '1 apertura' });
    await device(ctx.app, ctx.token('casillero-a')).ack('casillero-a', command.id);

    // Ya confirmada, no se vuelve a entregar.
    const third = await connectDevice(base, 'casillero-a', ctx.token('casillero-a'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(third.commands).toHaveLength(0);
    again.close();
    third.close();
  });

  it('si la máquina falla, queda registrado para el operador', async () => {
    const booth = await connectDevice(base, 'retratos', ctx.token('retratos'));
    const { purchase } = (await buy(ctx.app, { stationId: 'retratos', offerId: 'tira-4' })).body;
    await pay(ctx.app, purchase.id);
    const command = await booth.next();
    await device(ctx.app, ctx.token('retratos')).ack(
      'retratos',
      command.id,
      'failed',
      'sin papel fotográfico',
    );
    const r = await receipt(ctx.app, purchase.id);
    expect(r.activation).toMatchObject({ status: 'FAILED', detail: 'sin papel fotográfico' });
    booth.close();
  });
});

describe('Seguridad de la máquina y del webhook', () => {
  let ctx: Ctx;
  beforeEach(() => {
    ctx = boot({ REQUIRE_ONLINE_DEVICE: 'false', MAX_PURCHASES_PER_MINUTE: '2' });
  });
  afterEach(() => {
    ctx.close();
  });

  it('el stream de una máquina exige el token de SU estación', async () => {
    const base = await ctx.listen();
    const res = await fetch(`${base}/api/devices/imprime/stream`, {
      headers: { Authorization: `Bearer ${ctx.token('retratos')}` },
    });
    expect(res.status, await res.text()).toBe(401);
    const unknown = await fetch(`${base}/api/devices/nada/stream`);
    expect(unknown.status, await unknown.text()).toBe(404);
  });

  it('una orden no se puede confirmar desde otra estación', async () => {
    const { purchase } = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-1' })).body;
    await pay(ctx.app, purchase.id);
    const base = await ctx.listen();
    const printer = await connectDevice(base, 'imprime', ctx.token('imprime'));
    const command = await printer.next();
    const res = await device(ctx.app, ctx.token('retratos')).ack('retratos', command.id);
    expect(res.status).toBe(404);
    printer.close();
  });

  it('reportar antes de confirmar la orden es un error de protocolo', async () => {
    const { purchase } = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-1' })).body;
    await pay(ctx.app, purchase.id);
    const { activation } = await receipt(ctx.app, purchase.id);
    const res = await device(ctx.app, ctx.token('imprime')).report('imprime', activation.id);
    expect(res.status).toBe(409);
  });

  it('rechaza webhooks sin firma válida', async () => {
    const res = await request(ctx.app)
      .post('/webhooks/pey')
      .set({ 'webhook-id': 'msg_1', 'webhook-timestamp': String(Math.floor(Date.now() / 1000)) })
      .set('webhook-signature', 'v1,AAAA')
      .send('{"type":"codi.qr.payment_received"}');
    expect(res.status).toBe(401);
  });

  it('no enciende nada si Pey no confirma la transacción (pide reintento)', async () => {
    const { purchase } = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-1' })).body;
    const body = JSON.stringify({
      type: 'codi.qr.payment_received',
      transactionId: 'TX-QUE-PEY-NO-CONOCE',
      amount: 1,
      datePaid: Math.floor(Date.now() / 1000),
      metadata: { externalMetadata: { purchaseId: purchase.id, stationId: 'imprime' } },
    });
    const ts = Math.floor(Date.now() / 1000);
    const res = await request(ctx.app)
      .post('/webhooks/pey')
      .set({
        'content-type': 'application/json',
        'webhook-id': 'msg_forjado',
        'webhook-timestamp': String(ts),
        'webhook-signature': ctx.signer.sign('msg_forjado', ts, body),
      })
      .send(body);
    expect(res.status).toBe(503);
    expect((await receipt(ctx.app, purchase.id)).status).toBe('AWAITING_PAYMENT');
  });

  it('webhook perdido: la conciliación lo encuentra en Pey y enciende una sola vez', async () => {
    const { purchase } = (await buy(ctx.app, { stationId: 'casillero-a', offerId: 'recoger' })).body;
    await pay(ctx.app, purchase.id, { deliveries: 0 });
    expect((await receipt(ctx.app, purchase.id)).status).toBe('AWAITING_PAYMENT');

    const run = () => request(ctx.app).post('/api/ops/reconcile').set('Authorization', `Bearer ${ADMIN}`);
    expect((await run()).body).toMatchObject({ checked: 1, applied: 1, failed: 0 });
    expect((await receipt(ctx.app, purchase.id)).activation.status).toBe('QUEUED');
    expect((await run()).body).toMatchObject({ checked: 0, applied: 0 });
  });

  it('pone tope a los cobros por minuto en una estación', async () => {
    await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-1' });
    await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-1' });
    expect((await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-1' })).status).toBe(429);
  });

  it('valida el celular para la notificación CoDi', async () => {
    const bad = await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-1', channel: 'push', phone: '123' });
    expect(bad.status).toBe(422);
    const ok = await buy(ctx.app, {
      stationId: 'retratos',
      offerId: 'tira-4',
      channel: 'push',
      phone: '+52 55 1234 5678',
    });
    expect(ok.status).toBe(201);
    expect(ok.body.purchase).toMatchObject({
      channel: 'CODI_PUSH',
      phoneMasked: '••• ••• 5678',
      qrString: null,
    });
  });

  it('el operador obtiene el enlace de cada máquina; sin token no', async () => {
    const res = await request(ctx.app)
      .get('/api/admin/stations/imprime/device')
      .set('Authorization', `Bearer ${ADMIN}`);
    expect(res.body.deviceUrl).toBe(`https://prende.test/m/imprime#token=${ctx.token('imprime')}`);
    expect((await request(ctx.app).get('/api/admin/stations/imprime/device')).status).toBe(401);
  });
});
