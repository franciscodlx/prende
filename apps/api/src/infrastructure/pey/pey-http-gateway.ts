import { z } from 'zod';
import { PaymentProviderError } from '../../application/errors.js';
import type { CodiCharge, ConfirmedTransaction, PaymentGateway } from '../../application/ports.js';
import { Money } from '../../domain/money.js';

const qrResponse = z.object({ id: z.string(), qrString: z.string() });
const pnResponse = z.object({ transactionId: z.string(), codiId: z.string() });
const transactionResponse = z.object({
  id: z.string(),
  status: z.enum(['PENDING', 'PAID']),
  amount: z.number(),
  datePaid: z.number().int().optional(),
  amountBreakdown: z.object({ base: z.number() }).loose().optional(),
  metadata: z
    .object({ externalMetadata: z.record(z.string(), z.unknown()).optional() })
    .loose()
    .optional(),
});
const qrTransactionsResponse = z.object({ items: z.array(transactionResponse) });
const errorResponse = z.object({ error: z.object({ message: z.string(), type: z.string() }).loose() });

function toConfirmed(tx: z.infer<typeof transactionResponse>): ConfirmedTransaction {
  const external: Record<string, string> = {};
  for (const [k, v] of Object.entries(tx.metadata?.externalMetadata ?? {})) {
    external[k] = typeof v === 'string' ? v : JSON.stringify(v);
  }
  return {
    id: tx.id,
    status: tx.status,
    // base = lo que recibe el negocio; amount puede incluir la comisión que pagó el cliente.
    amount: Money.fromPesos(tx.amountBreakdown?.base ?? tx.amount),
    ...(tx.datePaid ? { paidAt: new Date(tx.datePaid * 1000) } : {}),
    externalMetadata: external,
  };
}

export interface PeyHttpGatewayOptions {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Adaptador de la API real (https://api.pey.mx). Autenticación Bearer; montos en pesos. */
export class PeyHttpGateway implements PaymentGateway {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: PeyHttpGatewayOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async createQr(charge: CodiCharge): Promise<{ codiQrId: string; qrString: string }> {
    const body = await this.call('POST', '/codi/qr', {
      amount: charge.amount.toPesos(),
      concept: charge.concept,
      numRef: charge.numRef,
      expiration: charge.expiresInSeconds,
      metadata: charge.metadata,
    });
    const qr = qrResponse.parse(body);
    return { codiQrId: qr.id, qrString: qr.qrString };
  }

  async sendPushNotification(
    charge: CodiCharge & { phone: string },
  ): Promise<{ transactionId: string; codiId: string }> {
    const body = await this.call('POST', '/codi/pn', {
      amount: charge.amount.toPesos(),
      phoneNumber: charge.phone,
      concept: charge.concept,
      numRef: charge.numRef,
      expiration: charge.expiresInSeconds,
      metadata: charge.metadata,
    });
    return pnResponse.parse(body);
  }

  async getTransaction(transactionId: string): Promise<ConfirmedTransaction | null> {
    const body = await this.call('GET', `/transaction/${encodeURIComponent(transactionId)}`, undefined, true);
    if (body === null) return null;
    return toConfirmed(transactionResponse.parse(body));
  }

  async listQrTransactions(codiQrId: string): Promise<ConfirmedTransaction[]> {
    const body = await this.call(
      'GET',
      `/transaction/codi/qr/${encodeURIComponent(codiQrId)}`,
      undefined,
      true,
    );
    if (body === null) return [];
    return qrTransactionsResponse.parse(body).items.map(toConfirmed);
  }

  private async call(
    method: 'GET' | 'POST',
    path: string,
    payload?: unknown,
    nullOn404 = false,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.options.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          Accept: 'application/json',
          ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      });
    } catch (error) {
      throw new PaymentProviderError(
        `Pey no respondió: ${error instanceof Error ? error.message : 'error de red'}`,
      );
    }
    if (nullOn404 && response.status === 404) return null;
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const parsed = errorResponse.safeParse(json);
      throw new PaymentProviderError(
        parsed.success ? parsed.data.error.message : `Pey respondió ${response.status}`,
        response.status,
        parsed.success ? parsed.data.error.type : undefined,
      );
    }
    return json;
  }
}
