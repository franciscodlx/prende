import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { type Command, DeviceAgent, type Machine, type SeenStore, type ServerApi } from './agent.js';
import { SseParser } from './sse.js';

/**
 * Agente de máquina. Uso:
 *   PRENDE_URL=http://localhost:7260 DEVICE_TOKEN=... pnpm device <estación>
 * Con ACTIVATE_CMD / STOP_CMD ejecuta un comando real (relé, `lp`, enchufe inteligente);
 * reciben PRENDE_KIND, PRENDE_LABEL, PRENDE_QUANTITY y PRENDE_ACTIVATION en el entorno.
 * En estaciones de acceso por sesión, lee códigos del teclado y los valida.
 */
const stationId = process.argv[2] ?? process.env['STATION_ID'];
const baseUrl = (process.env['PRENDE_URL'] ?? 'http://localhost:7260').replace(/\/$/, '');
const token = process.env['DEVICE_TOKEN'];
if (!stationId || !token) {
  console.error('Uso: DEVICE_TOKEN=... pnpm device <estación>   (token: pnpm device:token <estación>)');
  process.exit(2);
}
const log = (m: string) => {
  console.log(`[${new Date().toLocaleTimeString('es-MX')}] ${stationId}: ${m}`);
};
const auth = { Authorization: `Bearer ${token}` };
const idleTimeoutMs = Number(process.env['IDLE_TIMEOUT_MS'] ?? 60_000);
const run = promisify(execFile);

async function post(path: string, body: unknown): Promise<Response> {
  const res = await fetch(`${baseUrl}/api/devices/${stationId}${path}`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok && res.status !== 204) log(`El servidor respondió ${res.status} a ${path}`);
  return res;
}

const server: ServerApi = {
  ack: async (id, result, detail) => {
    await post(`/commands/${id}/ack`, { result, detail });
  },
  report: async (id, outcome, detail) => {
    await post(`/activations/${id}/report`, { outcome, detail });
  },
};

const shell = async (cmd: string | undefined, env: Record<string, string>) => {
  if (!cmd) return;
  await run('/bin/sh', ['-c', cmd], { env: { ...process.env, ...env }, timeout: 30_000 });
};

const machine: Machine = {
  async activate(c: Command) {
    await shell(process.env['ACTIVATE_CMD'], {
      PRENDE_KIND: c.kind,
      PRENDE_LABEL: c.label,
      PRENDE_QUANTITY: String(c.grant.quantity),
      PRENDE_ACTIVATION: c.activationId,
    });
    if (!process.env['ACTIVATE_CMD']) log(`(simulado) ${c.kind}: ${c.label}`);
  },
  async stop(activationId) {
    await shell(process.env['STOP_CMD'], { PRENDE_ACTIVATION: activationId });
  },
};

/** Ids cumplidos en disco: sobrevive reinicios del agente. */
function fileSeenStore(path: string): SeenStore {
  mkdirSync(dirname(path), { recursive: true });
  const ids = new Set<string>(existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as string[]) : []);
  return {
    has: (id) => ids.has(id),
    add: (id) => {
      ids.add(id);
      writeFileSync(path, JSON.stringify([...ids].slice(-500)));
    },
  };
}

const agent = new DeviceAgent(
  machine,
  server,
  fileSeenStore(resolve(process.env['SEEN_FILE'] ?? `.data/device-${stationId}.json`)),
  {
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => {
      clearTimeout(h as NodeJS.Timeout);
    },
  },
  log,
);

async function connectForever(): Promise<never> {
  let backoff = 1000;
  for (;;) {
    // Vigilante: el servidor manda un latido cada 25 s. Si pasan IDLE_TIMEOUT_MS sin un solo byte, la
    // conexión está medio abierta (wifi caído, NAT que olvidó la sesión): se corta y se reconecta.
    const watchdog = new AbortController();
    let idle: NodeJS.Timeout | undefined;
    const alive = () => {
      clearTimeout(idle);
      idle = setTimeout(() => {
        watchdog.abort(new Error(`sin latido en ${idleTimeoutMs / 1000}s`));
      }, idleTimeoutMs);
    };
    try {
      alive();
      const res = await fetch(`${baseUrl}/api/devices/${stationId}/stream`, {
        headers: auth,
        signal: watchdog.signal,
      });
      if (res.status === 401 || res.status === 404) {
        log(`Rechazado (${res.status}): revisa la estación y el token.`);
        process.exit(1);
      }
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      log('Conectada. Esperando pagos…');
      backoff = 1000;
      const parser = new SseParser();
      const decoder = new TextDecoder();
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        alive();
        for (const msg of parser.push(decoder.decode(chunk, { stream: true }))) {
          if (msg.event === 'command') await agent.handle(JSON.parse(msg.data) as Command);
        }
      }
      throw new Error('el servidor cerró la conexión');
    } catch (error) {
      const reason: unknown = watchdog.signal.aborted ? watchdog.signal.reason : error;
      log(
        `Sin conexión (${reason instanceof Error ? reason.message : 'error'}). Reintento en ${backoff / 1000}s`,
      );
      clearTimeout(idle);
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(backoff * 2, 30_000);
    }
  }
}

// Acceso por sesión: el torniquete valida códigos tecleados.
if (process.env['REDEEM'] === 'true' || stationId === 'cowork') {
  const rl = createInterface({ input: process.stdin });
  log('Teclea el código de 6 dígitos y Enter para validar la entrada.');
  rl.on('line', (line) => {
    void post('/redeem', { code: line.trim() }).then(async (res) => {
      const body = (await res.json().catch(() => ({}))) as {
        remaining?: number;
        error?: { message: string };
      };
      log(
        res.ok
          ? `✔ Adelante. Le quedan ${body.remaining} entradas.`
          : `✘ ${body.error?.message ?? 'Rechazado'}`,
      );
    });
  });
}

void connectForever();
