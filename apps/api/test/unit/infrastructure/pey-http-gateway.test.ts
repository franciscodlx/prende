import { describe, expect, it, vi } from 'vitest';
import { PaymentProviderError } from '../../../src/application/errors.js';
import { Money } from '../../../src/domain/money.js';
import { PeyHttpGateway } from '../../../src/infrastructure/pey/pey-http-gateway.js';

const charge = {
  amount: Money.fromPesos(150),
  concept: 'Taller Anticipo #1234567',
  numRef: '1234567',
  expiresInSeconds: 900,
  metadata: { purchaseId: 'q1' },
};

function gatewayWith(status: number, body: unknown) {
  const fetchImpl = vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
    ),
  );
  return {
    fetchImpl,
    gateway: new PeyHttpGateway({ baseUrl: 'https://api.test', apiKey: 'sk_test', fetchImpl }),
  };
}

const sentRequest = (fetchImpl: ReturnType<typeof vi.fn>) => {
  const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
  return { url, init, body: init.body ? JSON.parse(init.body as string) : undefined };
};

describe('PeyHttpGateway', () => {
  it('crea un QR con Bearer y montos en pesos', async () => {
    const { fetchImpl, gateway } = gatewayWith(201, { id: 'IDC1', qrString: '{"TYP":20}', qrImage: null });
    await expect(gateway.createQr(charge)).resolves.toEqual({ codiQrId: 'IDC1', qrString: '{"TYP":20}' });
    const { url, init, body } = sentRequest(fetchImpl);
    expect(url).toBe('https://api.test/codi/qr');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer sk_test');
    expect(body).toEqual({
      amount: 150,
      concept: charge.concept,
      numRef: '1234567',
      expiration: 900,
      metadata: { purchaseId: 'q1' },
    });
  });

  it('envía la notificación al celular', async () => {
    const { fetchImpl, gateway } = gatewayWith(200, { transactionId: 'TX1', codiId: '1'.repeat(20) });
    await expect(gateway.sendPushNotification({ ...charge, phone: '5512345678' })).resolves.toMatchObject({
      transactionId: 'TX1',
    });
    expect(sentRequest(fetchImpl).body).toMatchObject({ phoneNumber: '5512345678', amount: 150 });
  });

  it('confirma la transacción usando el monto base (sin comisión del pagador)', async () => {
    const { gateway } = gatewayWith(200, {
      id: 'TX1',
      status: 'PAID',
      amount: 102.5,
      amountBreakdown: { base: 100, tip: 0, fee: 2.5 },
      metadata: { externalMetadata: { purchaseId: 'q1' } },
    });
    const tx = await gateway.getTransaction('TX1');
    expect(tx).toMatchObject({ id: 'TX1', status: 'PAID', externalMetadata: { purchaseId: 'q1' } });
    expect(tx?.amount.toPesos()).toBe(100);
  });

  it('devuelve null si la transacción no existe', async () => {
    const { gateway } = gatewayWith(404, { error: { message: 'no', type: 'NOT_FOUND' } });
    await expect(gateway.getTransaction('nope')).resolves.toBeNull();
  });

  it('traduce errores de Pey', async () => {
    const { gateway } = gatewayWith(429, {
      error: { message: 'API call limit reached', type: 'CALL_LIMIT_REACHED' },
    });
    const error = await gateway.createQr(charge).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PaymentProviderError);
    expect(error).toMatchObject({ status: 429, providerType: 'CALL_LIMIT_REACHED' });
  });

  it('traduce fallas de red', async () => {
    const gateway = new PeyHttpGateway({
      baseUrl: 'https://api.test',
      apiKey: 'k',
      fetchImpl: () => Promise.reject(new Error('ECONNRESET')),
    });
    await expect(gateway.createQr(charge)).rejects.toThrow(/ECONNRESET/);
  });
});

describe('PeyHttpGateway · conciliación', () => {
  it('lista los pagos de un QR con monto base y fecha de pago', async () => {
    const { fetchImpl, gateway } = gatewayWith(200, {
      items: [
        {
          id: 'TX2',
          status: 'PAID',
          amount: 51.25,
          amountBreakdown: { base: 50, tip: 0, fee: 1.25 },
          datePaid: 1796000000,
        },
        { id: 'TX1', status: 'PENDING', amount: 50 },
      ],
      nextToken: null,
    });
    const txs = await gateway.listQrTransactions('IDC 1');
    expect(sentRequest(fetchImpl).url).toBe('https://api.test/transaction/codi/qr/IDC%201');
    expect(txs.map((t) => [t.id, t.status, t.amount.toPesos()])).toEqual([
      ['TX2', 'PAID', 50],
      ['TX1', 'PENDING', 50],
    ]);
    expect(txs[0]?.paidAt).toEqual(new Date(1796000000 * 1000));
    expect(txs[1]?.paidAt).toBeUndefined();
  });

  it('un QR sin transacciones (404) es una lista vacía', async () => {
    const { gateway } = gatewayWith(404, { error: { message: 'no', type: 'NOT_FOUND' } });
    await expect(gateway.listQrTransactions('IDC')).resolves.toEqual([]);
  });
});
