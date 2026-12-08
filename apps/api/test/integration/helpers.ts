import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { Express } from 'express';
import request from 'supertest';
import { loadConfig } from '../../src/main/config.js';
import { buildContainer } from '../../src/main/container.js';

export const ADMIN = 'token-de-prueba-prende-123';
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** Reloj que la prueba adelanta a mano. */
export function manualClock(start = new Date('2026-12-08T18:00:00Z')) {
  let t = start.getTime();
  return {
    now: () => new Date(t),
    advance: (ms: number) => {
      t += ms;
    },
  };
}

export function boot(env: Record<string, string> = {}, clock?: { now(): Date }) {
  const config = loadConfig({
    PEY_MODE: 'simulator',
    DATABASE_PATH: ':memory:',
    ADMIN_TOKEN: ADMIN,
    DEVICE_SECRET: 'secreto-de-maquinas-de-prueba',
    PUBLIC_BASE_URL: 'https://prende.test',
    RECONCILE_GRACE_SECONDS: '0',
    // Todas las pruebas compran desde 127.0.0.1: el tope por cliente se prueba aparte.
    MAX_PURCHASES_PER_CLIENT_PER_MINUTE: '1000',
    ...env,
  });
  const holder: { app?: Express } = {};
  const container = buildContainer(config, silent, {
    ...(clock ? { clock } : {}),
    deliver: async (body, headers) => {
      if (!holder.app) throw new Error('app no lista');
      const res = await request(holder.app).post('/webhooks/pey').set(headers).send(body);
      return { status: res.status };
    },
  });
  holder.app = container.app;
  const servers: Server[] = [];
  return {
    ...container,
    token: (stationId: string) => container.deviceAuth.tokenFor(stationId),
    /** Levanta un servidor real (los streams SSE no se prueban bien con supertest). */
    async listen(): Promise<string> {
      // En 127.0.0.1 explícito, no en «todas» (::): en macOS otro proceso puede tomar el mismo puerto
      // en 127.0.0.1 (dirección más específica) y robarse las conexiones de la prueba. Así se veían
      // 404 vacíos y 400 intermitentes que no venían de nuestra app.
      const server = container.app.listen(0, '127.0.0.1');
      servers.push(server);
      await new Promise((resolve) => server.once('listening', resolve));
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    close() {
      for (const s of servers) {
        s.closeAllConnections();
        s.close();
      }
      container.db.close();
    },
  };
}

export type Ctx = ReturnType<typeof boot>;

export interface WireCommand {
  id: string;
  activationId: string;
  action: 'activate' | 'extend';
  kind: string;
  label: string;
  grant: { quantity: number; unit: string };
  endsAt: string | null;
}

/** Una máquina de prueba: se conecta por SSE y junta las órdenes que recibe. */
export async function connectDevice(baseUrl: string, stationId: string, token: string) {
  const controller = new AbortController();
  const res = await fetch(`${baseUrl}/api/devices/${stationId}/stream`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: controller.signal,
  });
  if (res.status !== 200)
    throw new Error(`La máquina ${stationId} no pudo conectarse: ${res.status} ${await res.text()}`);
  const commands: WireCommand[] = [];
  const waiters: (() => void)[] = [];
  let hello = false;
  void (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let cut: number;
        while ((cut = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const event = /^event: (.+)$/m.exec(frame)?.[1];
          const data = /^data: (.+)$/m.exec(frame)?.[1];
          if (event === 'hello') hello = true;
          if (event === 'command' && data) commands.push(JSON.parse(data) as WireCommand);
          waiters.splice(0).forEach((w) => {
            w();
          });
        }
      }
    } catch {
      // cerrado por la prueba
    }
  })();
  const until = async (predicate: () => boolean, what: string) => {
    // Holgado: con la máquina cargada (E2E en paralelo, CI) 2 s producía fallas intermitentes.
    const deadline = Date.now() + 5000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(`La máquina no recibió: ${what}`);
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  };
  await until(() => hello, 'hello');
  return {
    commands,
    async next(count = 1): Promise<WireCommand> {
      await until(() => commands.length >= count, `${count} orden(es)`);
      return commands[count - 1]!;
    },
    close: () => {
      controller.abort();
    },
  };
}

export async function buy(
  app: Express,
  body: {
    stationId: string;
    offerId: string;
    channel?: 'qr' | 'push';
    phone?: string;
    extendsActivationId?: string;
  },
) {
  const res = await request(app)
    .post('/api/purchases')
    .send({ channel: 'qr', ...body });
  return res;
}

export const pay = (app: Express, purchaseId: string, extra: { amount?: number; deliveries?: number } = {}) =>
  request(app)
    .post('/dev/pey/simulate')
    .send({ purchaseId, ...extra });

export const receipt = async (app: Express, id: string) =>
  (await request(app).get(`/api/purchases/${id}`)).body;

export const device = (app: Express, token: string) => ({
  ack: (stationId: string, commandId: string, result: 'ok' | 'failed' = 'ok', detail?: string) =>
    request(app)
      .post(`/api/devices/${stationId}/commands/${commandId}/ack`)
      .set('Authorization', `Bearer ${token}`)
      .send({ result, ...(detail ? { detail } : {}) }),
  report: (stationId: string, activationId: string, outcome: 'done' | 'failed' = 'done') =>
    request(app)
      .post(`/api/devices/${stationId}/activations/${activationId}/report`)
      .set('Authorization', `Bearer ${token}`)
      .send({ outcome }),
  redeem: (stationId: string, code: string) =>
    request(app)
      .post(`/api/devices/${stationId}/redeem`)
      .set('Authorization', `Bearer ${token}`)
      .send({ code }),
});
