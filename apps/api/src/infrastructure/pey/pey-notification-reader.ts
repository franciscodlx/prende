import { z } from 'zod';
import { MalformedNotificationError } from '../../application/errors.js';
import type { NotificationReader, VerifiedNotification } from '../../application/ports.js';
import { Money } from '../../domain/money.js';
import type { StandardWebhooks } from './standard-webhooks.js';

/** Contrato de los eventos de pago CoDi (docs.pey.mx/docs/webhooks/codi/qr y /pn). */
const codiPayment = z.object({
  type: z.enum(['codi.qr.payment_received', 'codi.pn.payment_received']),
  transactionId: z.string().min(1),
  amount: z.number().positive(),
  datePaid: z.number().int().positive(),
  codiQrId: z.string().optional(),
  numRef: z.string().optional(),
  concept: z.string().optional(),
  metadata: z
    .object({ externalMetadata: z.record(z.string(), z.unknown()).optional() })
    .loose()
    .optional(),
});

const anyEvent = z.object({ type: z.string() }).loose();

function stringify(record: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(record ?? {})) {
    if (v !== null && v !== undefined) out[k] = typeof v === 'string' ? v : JSON.stringify(v);
  }
  return out;
}

export class PeyNotificationReader implements NotificationReader {
  constructor(
    private readonly signer: StandardWebhooks,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  read(rawBody: string, headers: Record<string, string | undefined>): VerifiedNotification {
    const deliveryId = this.signer.verify(rawBody, headers, this.clock());

    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      throw new MalformedNotificationError('el cuerpo no es JSON');
    }
    const envelope = anyEvent.safeParse(json);
    if (!envelope.success) throw new MalformedNotificationError('falta el campo type');

    if (
      envelope.data.type !== 'codi.qr.payment_received' &&
      envelope.data.type !== 'codi.pn.payment_received'
    ) {
      return { kind: 'other', deliveryId, eventType: envelope.data.type };
    }
    const parsed = codiPayment.safeParse(json);
    if (!parsed.success) throw new MalformedNotificationError(parsed.error.issues[0]?.message ?? 'contrato');
    const e = parsed.data;
    return {
      kind: 'payment_received',
      deliveryId,
      eventType: e.type,
      channel: e.type === 'codi.qr.payment_received' ? 'CODI_QR' : 'CODI_PUSH',
      transactionId: e.transactionId,
      ...(e.codiQrId ? { codiQrId: e.codiQrId } : {}),
      amount: Money.fromPesos(e.amount),
      paidAt: new Date(e.datePaid * 1000),
      externalMetadata: stringify(e.metadata?.externalMetadata),
    };
  }
}
