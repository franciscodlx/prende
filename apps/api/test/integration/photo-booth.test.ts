import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boot, buy, connectDevice, type Ctx, device, pay, receipt } from './helpers.js';

/** JPEG mínimo «completo»: cabecera FFD8FF, relleno y fin FFD9. */
const jpeg = (size = 4096) => {
  const b = Buffer.alloc(size, 0x11);
  b.set([0xff, 0xd8, 0xff, 0xe0], 0);
  b.set([0xff, 0xd9], size - 2);
  return b;
};

describe('Cabina de retratos: la tira llega al recibo de quien pagó', () => {
  let ctx: Ctx;
  let base: string;
  beforeEach(async () => {
    ctx = boot();
    base = await ctx.listen();
  });
  afterEach(() => {
    ctx.close();
  });

  const upload = (stationId: string, activationId: string, body: Buffer, token = ctx.token(stationId)) =>
    request(ctx.app)
      .post(`/api/devices/${stationId}/activations/${activationId}/photo`)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'image/jpeg')
      .send(body);

  async function runningBooth() {
    const booth = await connectDevice(base, 'retratos', ctx.token('retratos'));
    const { purchase } = (await buy(ctx.app, { stationId: 'retratos', offerId: 'tira-4' })).body;
    await pay(ctx.app, purchase.id);
    const command = await booth.next();
    await device(ctx.app, ctx.token('retratos')).ack('retratos', command.id);
    return { booth, purchase, command };
  }

  it('sube la tira mientras está encendida y el recibo la muestra y la sirve', async () => {
    const { booth, purchase, command } = await runningBooth();
    expect((await receipt(ctx.app, purchase.id)).photoUrl).toBeNull();
    expect((await request(ctx.app).get(`/api/purchases/${purchase.id}/photo`)).status).toBe(404);

    const photo = jpeg();
    expect((await upload('retratos', command.activationId, photo)).status).toBe(204);
    // Reintento de la cabina: reemplaza, no duplica ni falla.
    expect((await upload('retratos', command.activationId, photo)).status).toBe(204);

    expect((await receipt(ctx.app, purchase.id)).photoUrl).toBe(`/api/purchases/${purchase.id}/photo`);
    const served = await request(ctx.app).get(`/api/purchases/${purchase.id}/photo`).buffer(true);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('image/jpeg');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(served.headers['cache-control']).toContain('private');
    expect(Buffer.compare(served.body as Buffer, photo)).toBe(0);

    // Ya terminada, la cabina no puede cambiarla.
    await device(ctx.app, ctx.token('retratos')).report('retratos', command.activationId);
    expect((await upload('retratos', command.activationId, photo)).status).toBe(409);
    booth.close();
  });

  it('rechaza lo que no es un JPEG completo, lo enorme, y otras máquinas', async () => {
    const { booth, command } = await runningBooth();
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${'x'.repeat(2000)}</svg>`);
    const cut = jpeg().subarray(0, 3000); // sin el FFD9 final
    expect((await upload('retratos', command.activationId, svg)).body.error.type).toBe('INVALID_PHOTO');
    expect((await upload('retratos', command.activationId, cut)).status).toBe(422);
    expect((await upload('retratos', command.activationId, jpeg(5 * 1024 * 1024))).status).toBe(413);
    // Token de otra estación, o la activación vista desde otra estación: no existe para ella.
    expect((await upload('retratos', command.activationId, jpeg(), ctx.token('imprime'))).status).toBe(401);
    expect((await upload('imprime', command.activationId, jpeg())).status).toBe(404);
    booth.close();
  });

  it('una máquina que no es cabina no puede subir fotos', async () => {
    const printer = await connectDevice(base, 'imprime', ctx.token('imprime'));
    const { purchase } = (await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-1' })).body;
    await pay(ctx.app, purchase.id);
    const command = await printer.next();
    await device(ctx.app, ctx.token('imprime')).ack('imprime', command.id);
    const res = await upload('imprime', command.activationId, jpeg());
    expect(res.status).toBe(409);
    printer.close();
  });
});
