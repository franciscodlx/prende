import { describe, expect, it } from 'vitest';
import { PaymentProviderError } from '../../../src/application/errors.js';
import type { PaymentGateway, StationCatalog } from '../../../src/application/ports.js';
import { GetPaymentDiagnostics } from '../../../src/application/use-cases/payment-diagnostics.js';
import { type PreflightConfig, RunPreflight } from '../../../src/application/use-cases/preflight.js';

const now = new Date('2026-12-08T18:00:00Z');
const live: PreflightConfig = {
  mode: 'live',
  hasApiKey: true,
  webhookSecretLooksValid: true,
  publicBaseUrl: 'https://prende.franciscodlx.dev',
  confirmTransactions: true,
};

function run(config: Partial<PreflightConfig>, gatewayError?: Error, rejected: string[] = []) {
  const diagnostics = new GetPaymentDiagnostics({
    has: () => false,
    record: () => undefined,
    recent: () => [],
  });
  for (const reason of rejected) diagnostics.recordRejected(new Date(now.getTime() - 60_000), reason);
  const gateway = {
    getTransaction: () => (gatewayError ? Promise.reject(gatewayError) : Promise.resolve(null)),
  } as unknown as PaymentGateway;
  const catalog = {
    list: () => [{ id: 'imprime', name: 'Imprime', kind: 'print', paused: false }],
  } as unknown as StationCatalog;
  return new RunPreflight({
    config: { ...live, ...config },
    gateway,
    catalog,
    presence: { isOnline: () => true, connect: () => () => undefined },
    diagnostics,
    clock: { now: () => now },
  }).execute();
}

const status = async (p: ReturnType<typeof run>, id: string) => (await p).checks.find((c) => c.id === id);

describe('Prueba de $1: revisión previa (iteración 10)', () => {
  it('todo en orden: lista para cobrar y dice la URL exacta del webhook', async () => {
    const report = await run({});
    expect(report.ready).toBe(true);
    expect(report.webhookUrl).toBe('https://prende.franciscodlx.dev/webhooks/pey');
    expect(report.checks.every((c) => c.status === 'ok')).toBe(true);
  });

  it('API key rechazada por Pey → no está lista, y dice cuál revisar', async () => {
    const report = run({}, new PaymentProviderError('Unauthorized', 401));
    expect((await report).ready).toBe(false);
    expect((await status(report, 'apikey'))?.detail).toMatch(/no la de Arranca/);
  });

  it('secreto o reloj: distingue la causa de las firmas rechazadas', async () => {
    expect((await status(run({}, undefined, ['ninguna firma coincide']), 'signatures'))?.detail).toMatch(
      /PEY_WEBHOOK_SECRET no coincide/,
    );
    expect(
      (await status(run({}, undefined, ['mensaje fuera de la ventana de tiempo']), 'signatures'))?.detail,
    ).toMatch(/reloj del servidor/);
  });

  it('en vivo con localhost o sin secreto whsec_ no se puede probar', async () => {
    expect((await run({ publicBaseUrl: 'http://localhost:7260' })).ready).toBe(false);
    expect((await run({ webhookSecretLooksValid: false })).ready).toBe(false);
  });

  it('en simulador no exige API key ni URL pública', async () => {
    const report = await run({ mode: 'simulator', hasApiKey: false, publicBaseUrl: 'http://localhost:7260' });
    expect(report.ready).toBe(true);
    expect((await status(Promise.resolve(report), 'apikey'))?.status).toBe('info');
  });
});
