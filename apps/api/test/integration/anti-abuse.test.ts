import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { ADMIN, boot, buy, type Ctx, manualClock } from './helpers.js';

const MIN = 60_000;

describe('Anti-abuso (iteración 8)', () => {
  let ctx: Ctx;
  afterEach(() => {
    ctx.close();
  });

  const push = (stationId: string, offerId: string, phone: string) =>
    buy(ctx.app, { stationId, offerId, channel: 'push', phone });

  it('nadie bombardea la app del banco de otra persona: tope por celular aunque cambie de máquina', async () => {
    const clock = manualClock();
    ctx = boot({ REQUIRE_ONLINE_DEVICE: 'false' }, clock);
    expect((await push('imprime', 'bn-10', '55 1234 5678')).status).toBe(201);
    expect((await push('retratos', 'tira-4', '+52 1 55 1234 5678')).status).toBe(201); // mismo número
    expect((await push('casillero-a', 'recoger', '5512345678')).status).toBe(201);

    const blocked = await push('imprime', 'bn-10', '5512345678');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.message).toMatch(/paga con el código QR/);
    // Otro celular y el QR siguen funcionando.
    expect((await push('imprime', 'bn-10', '5587654321')).status).toBe(201);
    expect((await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).status).toBe(201);

    clock.advance(10 * MIN + 1);
    expect((await push('imprime', 'bn-10', '5512345678')).status).toBe(201);
  });

  it('el número completo no se guarda: solo los últimos 4 y una huella irreversible', async () => {
    ctx = boot({ REQUIRE_ONLINE_DEVICE: 'false' });
    await push('imprime', 'bn-10', '5512345678');
    const rows = ctx.db.prepare('SELECT snapshot FROM purchases').all() as { snapshot: string }[];
    const stored = rows.map((r) => r.snapshot).join('\n');
    expect(stored).not.toContain('5512345678');
    expect(stored).toContain('••• ••• 5678');
    expect(JSON.parse(rows[0]!.snapshot).phoneKey).toMatch(/^[\w-]{43}$/);
  });

  it('tope de cobros por cliente (IP), con Retry-After', async () => {
    ctx = boot({ REQUIRE_ONLINE_DEVICE: 'false', MAX_PURCHASES_PER_CLIENT_PER_MINUTE: '2' });
    for (let i = 0; i < 2; i++) {
      expect((await buy(ctx.app, { stationId: 'imprime', offerId: 'bn-10' })).status).toBe(201);
    }
    const res = await buy(ctx.app, { stationId: 'retratos', offerId: 'tira-4' });
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(res.body.error.message).toMatch(/Espera un minuto/);
    // Tras el túnel, cada visitante cuenta aparte (CF-Connecting-IP), no la IP del túnel.
    const other = await request(ctx.app)
      .post('/api/purchases')
      .set('CF-Connecting-IP', '203.0.113.7')
      .send({ channel: 'qr', stationId: 'imprime', offerId: 'bn-10' });
    expect(other.status).toBe(201);
  });

  it('tras varios tokens de operador equivocados, ni el correcto entra hasta que pase la ventana', async () => {
    ctx = boot({ MAX_ADMIN_FAILURES: '3' });
    const as = (token: string) =>
      request(ctx.app).get('/api/admin/attention').set('Authorization', `Bearer ${token}`);
    expect((await as(ADMIN)).status).toBe(200); // los aciertos no cuentan
    for (let i = 0; i < 3; i++) expect((await as('adivinando')).status).toBe(401);
    const locked = await as(ADMIN);
    expect(locked.status).toBe(429);
    expect(locked.headers['retry-after']).toBeDefined();
  });
});
