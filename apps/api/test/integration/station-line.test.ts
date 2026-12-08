import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, boot, buy, connectDevice, type Ctx, device, manualClock, pay, receipt } from './helpers.js';

const MIN = 60_000;
const LAVADORA = 'lavadora-3';

describe('Una persona a la vez: la fila de la lavadora (iteración 7)', () => {
  let ctx: Ctx;
  let base: string;
  let clock: ReturnType<typeof manualClock>;
  beforeEach(async () => {
    clock = manualClock();
    ctx = boot({}, clock);
    base = await ctx.listen();
  });
  afterEach(() => {
    ctx.close();
  });

  const station = async () => (await request(ctx.app).get(`/api/stations/${LAVADORA}`)).body;
  async function paid(offerId = 'min-15') {
    const { purchase } = (await buy(ctx.app, { stationId: LAVADORA, offerId })).body;
    await pay(ctx.app, purchase.id);
    return purchase.id as string;
  }

  it('quien paga con la máquina ocupada espera su turno: la máquina nunca recibe dos usos encimados', async () => {
    const machine = await connectDevice(base, LAVADORA, ctx.token(LAVADORA));
    const dev = device(ctx.app, ctx.token(LAVADORA));
    expect((await station()).line).toEqual({ busy: false, freeAt: null, waiting: 0, full: false });

    const ana = await paid('min-15');
    const first = await machine.next(1);
    await dev.ack(LAVADORA, first.id);

    // Antes de pagar, el kiosco ya sabe que está ocupada y hasta cuándo.
    expect((await station()).line).toMatchObject({
      busy: true,
      waiting: 0,
      freeAt: new Date(clock.now().getTime() + 15 * MIN).toISOString(),
    });

    const beto = await paid('min-30');
    const carla = await paid('min-15');
    expect(machine.commands).toHaveLength(1); // nada nuevo a la máquina mientras Ana la usa

    const b = (await receipt(ctx.app, beto)).activation;
    const c = (await receipt(ctx.app, carla)).activation;
    expect(b).toMatchObject({ status: 'WAITING', line: { position: 1 } });
    expect(c).toMatchObject({ status: 'WAITING', line: { position: 2 } });
    // Carla enciende tras los 15 de Ana y los 30 de Beto.
    expect(Date.parse(c.line.startsAt) - clock.now().getTime()).toBe(45 * MIN);
    expect((await station()).line).toMatchObject({ busy: true, waiting: 2 });

    // Ana termina → sale la orden de Beto, con sus minutos completos.
    clock.advance(15 * MIN);
    await dev.report(LAVADORA, first.activationId);
    const second = await machine.next(2);
    expect(second).toMatchObject({ action: 'activate', activationId: b.id, label: '30 minutos' });
    expect((await receipt(ctx.app, ana)).activation.status).toBe('DONE');
    expect((await receipt(ctx.app, beto)).activation).toMatchObject({ status: 'QUEUED', line: null });
    expect((await receipt(ctx.app, carla)).activation.line.position).toBe(1);

    // Los minutos de Beto cuentan desde que su máquina enciende, no desde que pagó.
    clock.advance(2 * MIN);
    await dev.ack(LAVADORA, second.id);
    const started = (await receipt(ctx.app, beto)).activation;
    expect(Date.parse(started.endsAt) - clock.now().getTime()).toBe(30 * MIN);
    machine.close();
  });

  it('una recarga en fila suma minutos sin mandar nada a la máquina; la orden lleva el total', async () => {
    const machine = await connectDevice(base, LAVADORA, ctx.token(LAVADORA));
    const dev = device(ctx.app, ctx.token(LAVADORA));
    await paid();
    const first = await machine.next(1);
    await dev.ack(LAVADORA, first.id);

    const waiting = (await receipt(ctx.app, await paid('min-15'))).activation;
    const { purchase: topUp } = (
      await buy(ctx.app, { stationId: LAVADORA, offerId: 'min-15', extendsActivationId: waiting.id })
    ).body;
    await pay(ctx.app, topUp.id);
    expect(machine.commands).toHaveLength(1);

    await dev.report(LAVADORA, first.activationId);
    expect(await machine.next(2)).toMatchObject({ activationId: waiting.id, label: '30 minutos' });
    machine.close();
  });

  it('si la máquina nunca avisa que terminó, el barrido destraba la fila pasado el margen', async () => {
    const machine = await connectDevice(base, LAVADORA, ctx.token(LAVADORA));
    const dev = device(ctx.app, ctx.token(LAVADORA));
    await paid('min-15');
    await dev.ack(LAVADORA, (await machine.next(1)).id);
    await paid('min-15');

    clock.advance(15 * MIN);
    expect(ctx.line.sweep()).toBe(0); // terminó su hora, pero aún dentro del margen
    clock.advance(2 * MIN + 1);
    expect(ctx.line.sweep()).toBe(1);
    await machine.next(2);
    expect(ctx.line.sweep()).toBe(0); // la nueva orden ocupa la máquina
    machine.close();
  });

  it('fila llena: no se cobra a quien tendría que esperar demasiado', async () => {
    const machine = await connectDevice(base, LAVADORA, ctx.token(LAVADORA));
    await paid('min-1');
    for (let i = 0; i < 5; i++) await paid('min-1');
    expect((await station()).line).toMatchObject({ waiting: 5, full: true });
    const res = await buy(ctx.app, { stationId: LAVADORA, offerId: 'min-1' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ type: 'LINE_FULL' });
    expect(res.body.error.message).toMatch(/No te cobramos nada/);
    machine.close();
  });

  it('un reintento del operador respeta la fila', async () => {
    const machine = await connectDevice(base, LAVADORA, ctx.token(LAVADORA));
    const dev = device(ctx.app, ctx.token(LAVADORA));
    const ana = await paid();
    const first = await machine.next(1);
    await dev.ack(LAVADORA, first.id, 'failed', 'no arrancó');
    // Ana falló: Beto paga y enciende (la máquina quedó libre).
    await paid();
    const second = await machine.next(2);
    await dev.ack(LAVADORA, second.id);

    const retry = await request(ctx.app)
      .post(`/api/admin/activations/${first.activationId}/retry`)
      .set('Authorization', `Bearer ${ADMIN}`);
    expect(retry.status).toBe(204);
    expect((await receipt(ctx.app, ana)).activation).toMatchObject({ status: 'WAITING', attempts: 2 });
    expect(machine.commands).toHaveLength(2);

    await dev.report(LAVADORA, second.activationId);
    expect(await machine.next(3)).toMatchObject({ activationId: first.activationId });
    machine.close();
  });

  it('las demás máquinas no hacen fila: la impresora recibe cada orden al pagarse', async () => {
    const printer = await connectDevice(base, 'imprime', ctx.token('imprime'));
    for (let i = 0; i < 2; i++) {
      const { purchase } = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).body;
      await pay(ctx.app, purchase.id);
    }
    await printer.next(2);
    expect((await request(ctx.app).get('/api/stations/imprime')).body.line).toBeNull();
    printer.close();
  });
});
