import type { DomainEvent } from '../../domain/events.js';
import type { Purchase } from '../../domain/purchase.js';
import type {
  EventPublisher,
  NotificationReader,
  PaymentGateway,
  PaymentTrace,
  PurchaseRepository,
  UnitOfWork,
  VerifiedNotification,
  WebhookInbox,
} from '../ports.js';
import type { ApplyOutcome, PaymentApplier } from './payment-applier.js';

/**
 * Además de los resultados de PaymentApplier:
 * - ignored: evento que no nos interesa (p. ej. bank.account.updated).
 * - unconfirmed: Pey aún no da la transacción como PAID; se pide reintento sin encender nada.
 */
export type NotificationOutcome = ApplyOutcome | 'ignored' | 'unconfirmed';

export interface NotificationResult {
  outcome: NotificationOutcome;
  purchaseId?: string;
  events: DomainEvent[];
}

export interface HandlePaymentNotificationDeps {
  reader: NotificationReader;
  gateway: PaymentGateway;
  purchases: PurchaseRepository;
  inbox: WebhookInbox;
  uow: UnitOfWork;
  publisher: EventPublisher;
  applier: PaymentApplier;
  /** Rayos X de cada compra (ADR 0014). */
  trace: PaymentTrace;
  clock: { now(): Date };
  /** Re-consultar la transacción en Pey antes de cumplir (ADR 0002). */
  confirmWithProvider: boolean;
}

type PaymentNotification = Extract<VerifiedNotification, { kind: 'payment_received' }>;

/**
 * «Confirma el pago en el servidor y evita cumplir dos veces el mismo cargo»:
 *
 * 1. Autentica la firma (Standard Webhooks) sobre el cuerpo crudo.
 * 2. Deduplica por webhook-id (bandeja de entrada).
 * 3. Confirma la transacción contra la API de Pey (activado por defecto).
 * 4. En UNA transacción aplica el pago: libro por transactionId, activación única por compra y
 *    orden a la máquina en la bandeja de salida.
 * 5. Publica los hechos solo después del commit.
 */
export class HandlePaymentNotification {
  constructor(private readonly deps: HandlePaymentNotificationDeps) {}

  async execute(rawBody: string, headers: Record<string, string | undefined>): Promise<NotificationResult> {
    const { reader, inbox, uow } = this.deps;
    const notification = reader.read(rawBody, headers);

    if (inbox.has(notification.deliveryId)) {
      this.note(notification, 'webhook_duplicate');
      return { outcome: 'duplicate', events: [] };
    }

    if (notification.kind === 'other') {
      uow.run(() => {
        inbox.record(notification.deliveryId, notification.eventType, 'ignored');
      });
      return { outcome: 'ignored', events: [] };
    }

    let amount = notification.amount;
    if (this.deps.confirmWithProvider) {
      const tx = await this.deps.gateway.getTransaction(notification.transactionId);
      // Sin registrar en la bandeja: si Pey reintenta, se vuelve a confirmar.
      if (tx?.status !== 'PAID') {
        this.note(notification, 'webhook_unconfirmed', { status: tx?.status ?? 'NOT_FOUND' });
        return { outcome: 'unconfirmed', events: [] };
      }
      amount = tx.amount;
    }

    const result = uow.run((): NotificationResult => {
      // Re-chequeo dentro de la transacción: dos entregas simultáneas no pasan ambas.
      if (inbox.has(notification.deliveryId)) {
        this.note(notification, 'webhook_duplicate');
        return { outcome: 'duplicate', events: [] };
      }
      const purchase = this.match(notification);
      if (purchase) {
        this.deps.trace.record({
          purchaseId: purchase.id,
          at: this.deps.clock.now(),
          step: 'webhook_received',
          data: {
            deliveryId: notification.deliveryId,
            transactionId: notification.transactionId,
            confirmedWithProvider: this.deps.confirmWithProvider,
            amountCents: amount.cents,
          },
        });
      }
      const applied: NotificationResult = purchase
        ? this.deps.applier.apply(purchase, {
            transactionId: notification.transactionId,
            amount,
            channel: notification.channel,
            paidAt: notification.paidAt,
          })
        : { outcome: 'unmatched', events: [] };
      // Otro webhook-id con el MISMO cargo: lo detiene el libro de cargos (segunda barrera).
      if (purchase && applied.outcome === 'duplicate') {
        this.note(notification, 'ledger_duplicate', {}, purchase);
      }
      inbox.record(notification.deliveryId, notification.eventType, applied.outcome);
      return applied;
    });
    this.deps.publisher.publish(result.events);
    return result;
  }

  /** Deja constancia en el diario de la compra, si se puede casar (si no, no hay a quién anotarle). */
  private note(
    n: VerifiedNotification,
    step: string,
    data: Record<string, unknown> = {},
    purchase: Purchase | null = n.kind === 'payment_received' ? this.match(n) : null,
  ): void {
    if (!purchase) return;
    this.deps.trace.record({
      purchaseId: purchase.id,
      at: this.deps.clock.now(),
      step,
      data: { deliveryId: n.deliveryId, ...data },
    });
  }

  /** Casa el pago con nuestra compra: primero por metadata propia, luego por las referencias de Pey. */
  private match(n: PaymentNotification): Purchase | null {
    const { purchases } = this.deps;
    const byMetadata = n.externalMetadata['purchaseId'];
    const candidate =
      (byMetadata ? purchases.findById(byMetadata) : null) ??
      (n.codiQrId ? purchases.findByCodiQrId(n.codiQrId) : null) ??
      purchases.findByProviderTransactionId(n.transactionId);
    if (!candidate) return null;
    const stationFromMetadata = n.externalMetadata['stationId'];
    if (stationFromMetadata && stationFromMetadata !== candidate.stationId) return null;
    return candidate;
  }
}
