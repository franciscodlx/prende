import type { DomainEvent } from '../../domain/events.js';
import type { Purchase } from '../../domain/purchase.js';
import type {
  Clock,
  ConfirmedTransaction,
  EventPublisher,
  PaymentGateway,
  PaymentTrace,
  PurchaseRepository,
  UnitOfWork,
} from '../ports.js';
import type { PaymentApplier } from './payment-applier.js';

export interface ReconcileResult {
  checked: number;
  applied: number;
  failed: number;
}

export interface ReconcilePaymentsDeps {
  gateway: PaymentGateway;
  purchases: PurchaseRepository;
  uow: UnitOfWork;
  publisher: EventPublisher;
  applier: PaymentApplier;
  clock: Clock;
  /** Rayos X (ADR 0014): la conciliación deja constancia de lo que aplicó. */
  trace?: PaymentTrace;
  /** Margen después de la expiración en que todavía se pregunta (el banco puede tardar). */
  graceSeconds: number;
  onError?: (purchase: Purchase, error: unknown) => void;
}

/**
 * Red de seguridad del webhook (ADR 0005): pregunta a Pey por las compras pendientes y aplica
 * lo que ya esté PAID por el mismo PaymentApplier. Si el webhook llega después, el libro lo marca
 * como duplicado: la máquina nunca se enciende dos veces, sin importar quién llegue primero.
 */
export class ReconcilePayments {
  private running = false;

  constructor(private readonly deps: ReconcilePaymentsDeps) {}

  async execute(): Promise<ReconcileResult> {
    // Una sola corrida a la vez (el intervalo y el botón «Conciliar ahora» pueden coincidir).
    if (this.running) return { checked: 0, applied: 0, failed: 0 };
    this.running = true;
    try {
      const cutoff = new Date(this.deps.clock.now().getTime() - this.deps.graceSeconds * 1000);
      const pending = this.deps.purchases.listPendingSince(cutoff);
      const result: ReconcileResult = { checked: pending.length, applied: 0, failed: 0 };
      for (const purchase of pending) {
        try {
          for (const tx of await this.paidTransactions(purchase)) {
            if (this.applyOne(purchase, tx)) result.applied += 1;
          }
        } catch (error) {
          result.failed += 1;
          this.deps.onError?.(purchase, error);
        }
      }
      return result;
    } finally {
      this.running = false;
    }
  }

  private async paidTransactions(purchase: Purchase): Promise<ConfirmedTransaction[]> {
    const { gateway } = this.deps;
    const ref = purchase.providerRef;
    if (purchase.channel === 'CODI_QR' && ref.codiQrId) {
      return (await gateway.listQrTransactions(ref.codiQrId)).filter((t) => t.status === 'PAID');
    }
    if (purchase.channel === 'CODI_PUSH' && ref.transactionId) {
      const tx = await gateway.getTransaction(ref.transactionId);
      return tx?.status === 'PAID' ? [tx] : [];
    }
    return [];
  }

  private applyOne(purchase: Purchase, tx: ConfirmedTransaction): boolean {
    let events: DomainEvent[] = [];
    const outcome = this.deps.uow.run(() => {
      // Releer dentro de la transacción: el webhook pudo haberla aplicado mientras preguntábamos.
      const current = this.deps.purchases.findById(purchase.id) ?? purchase;
      const r = this.deps.applier.apply(current, {
        transactionId: tx.id,
        amount: tx.amount,
        channel: purchase.channel,
        paidAt: tx.paidAt ?? this.deps.clock.now(),
      });
      events = r.events;
      this.deps.trace?.record({
        purchaseId: current.id,
        at: this.deps.clock.now(),
        step: 'reconciled',
        data: { transactionId: tx.id, outcome: r.outcome },
      });
      return r.outcome;
    });
    this.deps.publisher.publish(events);
    return outcome === 'applied';
  }
}
