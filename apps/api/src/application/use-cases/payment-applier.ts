import { Activation } from '../../domain/activation.js';
import type { CommandAction, DeviceCommand } from '../../domain/device-command.js';
import type { DomainEvent } from '../../domain/events.js';
import type { ConfirmedPayment, PaymentChannel, Purchase } from '../../domain/purchase.js';
import { deliveryModeOf, describeGrant } from '../../domain/station.js';
import type {
  ActivationRepository,
  Clock,
  CommandOutbox,
  IdGenerator,
  PaymentLedger,
  PurchaseRepository,
} from '../ports.js';

/**
 * applied: el pago encendió (o extendió) algo · short: llegó menos, no se enciende nada ·
 * extra: segundo cargo distinto sobre una compra ya cerrada · duplicate: ese cargo ya se aplicó ·
 * unmatched: pago que no corresponde a ninguna compra.
 */
export type ApplyOutcome = 'applied' | 'short' | 'extra' | 'duplicate' | 'unmatched';

export interface ApplyResult {
  outcome: ApplyOutcome;
  purchaseId?: string;
  events: DomainEvent[];
}

export interface PaymentApplierDeps {
  purchases: PurchaseRepository;
  activations: ActivationRepository;
  outbox: CommandOutbox;
  ledger: PaymentLedger;
  ids: IdGenerator;
  clock: Clock;
}

/**
 * Aplica un pago YA confirmado. Es el único camino a encender una máquina: lo usan el webhook y
 * la conciliación, así que las garantías de «una sola vez» (ADR 0002) valen para los dos.
 * Debe llamarse dentro de una UnitOfWork; quien llama publica los eventos tras el commit.
 */
export class PaymentApplier {
  constructor(private readonly deps: PaymentApplierDeps) {}

  apply(purchase: Purchase, payment: ConfirmedPayment & { channel: PaymentChannel }): ApplyResult {
    const { purchases, ledger } = this.deps;
    const fresh = ledger.recordOnce({
      transactionId: payment.transactionId,
      purchaseId: purchase.id,
      amount: payment.amount,
      channel: payment.channel,
    });
    if (!fresh) return { outcome: 'duplicate', purchaseId: purchase.id, events: [] };

    const events = purchase.applyPayment(payment);
    purchases.save(purchase);

    const first = events[0];
    if (first?.type === 'PaymentShort') return { outcome: 'short', purchaseId: purchase.id, events };
    if (first?.type === 'ExtraPaymentReceived') return { outcome: 'extra', purchaseId: purchase.id, events };

    events.push(...this.fulfil(purchase));
    return { outcome: 'applied', purchaseId: purchase.id, events };
  }

  /** Enciende: recarga una activación de tiempo en curso o crea una nueva. */
  private fulfil(purchase: Purchase): DomainEvent[] {
    const { activations, clock } = this.deps;
    const now = clock.now();

    if (purchase.extendsActivationId) {
      const current = activations.findById(purchase.extendsActivationId);
      // Si ya terminó cuando llegó el pago, no se pierde: se enciende un uso nuevo.
      if (current?.canExtend()) {
        const events = current.extend(purchase.id, purchase.grant.quantity, now);
        activations.save(current);
        return [...events, ...this.command(current, 'extend', purchase)];
      }
    }

    const { activation, events } = Activation.create({
      id: this.deps.ids.newId(),
      purchaseId: purchase.id,
      stationId: purchase.stationId,
      kind: purchase.stationKind,
      grant: purchase.grant,
      ...(deliveryModeOf(purchase.stationKind) === 'pass'
        ? { accessCode: this.uniqueAccessCode(purchase.stationId) }
        : {}),
      now,
    });
    activations.insert(activation);
    if (deliveryModeOf(activation.kind) === 'pass') return events;
    return [...events, ...this.command(activation, 'activate', purchase)];
  }

  private command(activation: Activation, action: CommandAction, purchase: Purchase): DomainEvent[] {
    const now = this.deps.clock.now();
    const grant = action === 'extend' ? purchase.grant : activation.grant;
    const command: DeviceCommand = {
      id: this.deps.ids.newId(),
      stationId: activation.stationId,
      activationId: activation.id,
      action,
      payload: {
        kind: activation.kind,
        label: describeGrant(grant),
        grant,
        endsAt: activation.endsAt?.toISOString() ?? null,
      },
      status: 'PENDING',
      createdAt: now,
      ackedAt: null,
    };
    this.deps.outbox.add(command);
    return [
      {
        type: 'CommandIssued',
        purchaseId: activation.purchaseId,
        stationId: activation.stationId,
        activationId: activation.id,
        commandId: command.id,
        occurredAt: now,
      },
    ];
  }

  /** Dos pases vigentes de la misma estación nunca comparten código. */
  private uniqueAccessCode(stationId: string): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = this.deps.ids.accessCode();
      if (!this.deps.activations.findActivePass(stationId, code)) return code;
    }
    throw new Error('No se pudo generar un código de acceso libre');
  }
}
