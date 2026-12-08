import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { CodiCharge, ConfirmedTransaction, PaymentGateway } from '../../application/ports.js';
import { Money } from '../../domain/money.js';
import type { StandardWebhooks } from './standard-webhooks.js';

export type WebhookDelivery = (body: string, headers: Record<string, string>) => Promise<{ status: number }>;

interface IssuedCharge {
  channel: 'qr' | 'pn';
  charge: CodiCharge;
  codiQrId?: string;
  transactionId?: string;
}

export interface SimulatedPayment {
  /** codiQrId (QR) o transactionId (notificación) de la solicitud emitida. */
  ref: string;
  /** Monto que paga el cliente; por defecto el del cobro. Útil para pagos parciales. */
  amount?: number;
  /**
   * Cuántas veces se entrega el MISMO webhook: >1 demuestra la deduplicación; 0 simula un
   * webhook perdido (el pago existe en Pey y solo la conciliación lo encuentra).
   */
  deliveries?: number;
}

/**
 * Pey no tiene sandbox (ADR 0004). El simulador implementa el mismo puerto que la API real y,
 * al «pagar», firma el webhook con Standard Webhooks y lo entrega al endpoint real de la app:
 * la ruta de verificación, deduplicación y cumplimiento es exactamente la de producción.
 */
export class PeySimulator implements PaymentGateway {
  private readonly issued = new Map<string, IssuedCharge>();
  private readonly paid = new Map<string, ConfirmedTransaction>();
  private readonly qrPayments = new Map<string, ConfirmedTransaction[]>();

  constructor(
    private readonly signer: StandardWebhooks,
    private readonly deliver: WebhookDelivery,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  createQr(charge: CodiCharge): Promise<{ codiQrId: string; qrString: string }> {
    const codiQrId = randomBytes(5).toString('hex');
    this.issued.set(codiQrId, { channel: 'qr', charge, codiQrId });
    // Misma forma que devuelve Pey; el «SIM» deja claro que no es cobrable.
    const qrString = JSON.stringify({
      TYP: 20,
      v: { DEV: 'SIM' },
      ic: { IDC: codiQrId, DES: charge.concept },
    });
    return Promise.resolve({ codiQrId, qrString });
  }

  sendPushNotification(
    charge: CodiCharge & { phone: string },
  ): Promise<{ transactionId: string; codiId: string }> {
    const transactionId = ulidLike();
    const codiId = Array.from({ length: 20 }, () => randomInt(0, 10)).join('');
    this.issued.set(transactionId, { channel: 'pn', charge, transactionId });
    return Promise.resolve({ transactionId, codiId });
  }

  getTransaction(transactionId: string): Promise<ConfirmedTransaction | null> {
    return Promise.resolve(this.paid.get(transactionId) ?? null);
  }

  listQrTransactions(codiQrId: string): Promise<ConfirmedTransaction[]> {
    return Promise.resolve(this.qrPayments.get(codiQrId) ?? []);
  }

  /** Simula que el cliente pagó desde su app bancaria. Devuelve los HTTP status de cada entrega. */
  async pay(payment: SimulatedPayment): Promise<{ transactionId: string; statuses: number[] }> {
    const issued = this.issued.get(payment.ref);
    if (!issued) throw new Error(`El simulador no emitió ningún cobro con referencia ${payment.ref}`);

    const amount = payment.amount ?? issued.charge.amount.toPesos();
    const transactionId = issued.transactionId ?? ulidLike();
    const now = this.clock();
    const body = JSON.stringify({
      type: issued.channel === 'qr' ? 'codi.qr.payment_received' : 'codi.pn.payment_received',
      amount,
      apiKeyId: 'sim-api-key',
      ...(issued.codiQrId ? { codiQrId: issued.codiQrId } : {}),
      concept: issued.charge.concept,
      datePaid: Math.floor(now.getTime() / 1000),
      numRef: issued.charge.numRef,
      transactionId,
      metadata: {
        clabe: '000000000000000000',
        bankCode: 40012,
        accountType: 40,
        description: issued.charge.concept,
        trackingKey: `SIM${randomInt(1_000_000, 9_999_999)}`,
        externalMetadata: issued.charge.metadata,
      },
    });
    const confirmed: ConfirmedTransaction = {
      id: transactionId,
      status: 'PAID',
      amount: Money.fromPesos(amount),
      paidAt: now,
      externalMetadata: issued.charge.metadata,
    };
    this.paid.set(transactionId, confirmed);
    if (issued.codiQrId) {
      this.qrPayments.set(issued.codiQrId, [confirmed, ...(this.qrPayments.get(issued.codiQrId) ?? [])]);
    }

    const webhookId = `msg_${randomUUID()}`;
    const timestamp = Math.floor(now.getTime() / 1000);
    const headers = {
      'content-type': 'application/json',
      'webhook-id': webhookId,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': this.signer.sign(webhookId, timestamp, body),
    };
    const statuses: number[] = [];
    for (let i = 0; i < (payment.deliveries ?? 1); i++)
      statuses.push((await this.deliver(body, headers)).status);
    return { transactionId, statuses };
  }
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function ulidLike(): string {
  return Array.from({ length: 26 }, () => CROCKFORD[randomInt(0, 32)]).join('');
}
