import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, boot, buy, connectDevice, type Ctx, device, manualClock, pay, receipt } from './helpers.js';

const asAdmin = (r: request.Test) => r.set('Authorization', `Bearer ${ADMIN}`);

describe('Nada se queda atorado (iteración 11)', () => {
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

  const attention = async () => (await asAdmin(request(ctx.app).get('/api/admin/attention'))).body.items;

  /** Pagan y la máquina se cae antes de confirmar. */
  async function paidThenOffline() {
    const printer = await connectDevice(base, 'imprime', ctx.token('imprime'));
    const { purchase } = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).body;
    await pay(ctx.app, purchase.id);
    const command = await printer.next(1);
    printer.close();
    return { purchase, command };
  }

  it('una orden sin confirmar pasado el umbral aparece primero, y el recibo lo dice', async () => {
    const { purchase } = await paidThenOffline();
    clock.advance(30_000);
    expect(await attention()).toEqual([]);
    expect((await receipt(ctx.app, purchase.id)).activation).toMatchObject({
      status: 'QUEUED',
      stuck: false,
    });

    clock.advance(31_000);
    const [item] = await attention();
    expect(item).toMatchObject({
      reason: 'stuck',
      purchaseId: purchase.id,
      canRetry: false,
      paidText: '$8.00',
    });
    expect(item.waitingSince).toBeTruthy();
    expect((await receipt(ctx.app, purchase.id)).activation.stuck).toBe(true);
  });

  it('darla por fallida CANCELA la orden: si la máquina vuelve, no la ejecuta; luego se reintenta con orden nueva', async () => {
    const { purchase, command } = await paidThenOffline();
    clock.advance(61_000);
    const [item] = await attention();
    expect(
      (await asAdmin(request(ctx.app).post(`/api/admin/activations/${item.activationId}/give-up`))).status,
    ).toBe(204);

    const failed = (await receipt(ctx.app, purchase.id)).activation;
    expect(failed).toMatchObject({ status: 'FAILED', detail: 'la máquina no confirmó la orden a tiempo' });
    const [now] = await attention();
    expect(now).toMatchObject({ reason: 'failed', canRetry: true });

    // La máquina vuelve: la orden cancelada ya no se le entrega; un ack tardío no enciende nada.
    const back = await connectDevice(base, 'imprime', ctx.token('imprime'));
    const dev = device(ctx.app, ctx.token('imprime'));
    await dev.ack('imprime', command.id);
    expect((await receipt(ctx.app, purchase.id)).activation.status).toBe('FAILED');
    expect(back.commands).toHaveLength(0);

    // Reintentar: orden NUEVA, que sí llega.
    await asAdmin(request(ctx.app).post(`/api/admin/activations/${item.activationId}/retry`));
    const retry = await back.next(1);
    expect(retry.id).not.toBe(command.id);
    back.close();
  });

  it('solo se da por fallida una orden en cola', async () => {
    const printer = await connectDevice(base, 'imprime', ctx.token('imprime'));
    const { purchase } = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).body;
    await pay(ctx.app, purchase.id);
    const command = await printer.next(1);
    await device(ctx.app, ctx.token('imprime')).ack('imprime', command.id);
    const res = await asAdmin(
      request(ctx.app).post(`/api/admin/activations/${command.activationId}/give-up`),
    );
    expect(res.status).toBe(409);
    printer.close();
  });
});
