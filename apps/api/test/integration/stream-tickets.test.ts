import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, boot, type Ctx } from './helpers.js';

/** Abre un stream y devuelve su estado HTTP (cierra en cuanto llegan los encabezados). */
async function open(url: string, headers: Record<string, string> = {}): Promise<number> {
  const ctrl = new AbortController();
  const res = await fetch(url, { headers, signal: ctrl.signal });
  ctrl.abort();
  return res.status;
}

describe('Boletos para los streams (iteración 12)', () => {
  let ctx: Ctx;
  let base: string;
  beforeEach(async () => {
    ctx = boot();
    base = await ctx.listen();
  });
  afterEach(() => {
    ctx.close();
  });

  const ticket = async (path: string, token: string) =>
    (await request(ctx.app).post(path).set('Authorization', `Bearer ${token}`)).body.ticket as string;

  it('el token ya no sirve en la URL: solo encabezado o boleto', async () => {
    expect(await open(`${base}/api/admin/stream?token=${ADMIN}`)).toBe(401);
    expect(await open(`${base}/api/admin/stream`, { Authorization: `Bearer ${ADMIN}` })).toBe(200);
    const device = ctx.token('imprime');
    expect(await open(`${base}/api/devices/imprime/stream?token=${device}`)).toBe(401);
  });

  it('un boleto abre UNA conexión, solo de su alcance', async () => {
    const t = await ticket('/api/admin/stream-ticket', ADMIN);
    expect(t).toMatch(/^[\w-]{32}$/);
    expect(await open(`${base}/api/admin/stream?ticket=${t}`)).toBe(200);
    expect(await open(`${base}/api/admin/stream?ticket=${t}`)).toBe(401); // ya usado

    const d = await ticket('/api/devices/imprime/stream-ticket', ctx.token('imprime'));
    expect(await open(`${base}/api/devices/retratos/stream?ticket=${d}`)).toBe(401); // otra estación
    const d2 = await ticket('/api/devices/imprime/stream-ticket', ctx.token('imprime'));
    expect(await open(`${base}/api/devices/imprime/stream?ticket=${d2}`)).toBe(200);
  });

  it('pedir un boleto exige el token correcto', async () => {
    expect((await request(ctx.app).post('/api/admin/stream-ticket')).status).toBe(401);
    expect(
      (await request(ctx.app).post('/api/devices/imprime/stream-ticket').set('Authorization', 'Bearer x'))
        .status,
    ).toBe(401);
  });
});
