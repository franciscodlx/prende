import type { DomainEvent } from './events.js';
import { Money } from './money.js';
import type { Grant, StationKind } from './station.js';

export type PaymentChannel = 'CODI_QR' | 'CODI_PUSH';

/**
 * AWAITING_PAYMENT → PAID         (pago completo: se activa la máquina)
 * AWAITING_PAYMENT → UNDERPAID    (llegó menos dinero: no se activa; lo atiende el operador)
 * Un pago tardío (después de la vigencia) se acepta: el dinero ya se movió y hay que cumplir.
 */
export type PurchaseStatus = 'AWAITING_PAYMENT' | 'PAID' | 'UNDERPAID';

export interface ProviderRef {
  codiQrId?: string;
  transactionId?: string;
}

export interface PurchaseSnapshot {
  id: string;
  stationId: string;
  stationKind: StationKind;
  offerId: string;
  offerLabel: string;
  grant: Grant;
  priceCents: number;
  channel: PaymentChannel;
  numRef: string;
  providerRef: ProviderRef;
  qrString: string | null;
  phoneMasked: string | null;
  /**
   * Huella opaca del celular (HMAC con secreto del servidor), solo para el tope anti-acoso de cobros
   * por notificación. No se puede revertir al número. Ausente en compras anteriores a la iteración 8.
   */
  phoneKey?: string | null;
  /** Si es una recarga de tiempo, la activación que extiende. */
  extendsActivationId: string | null;
  status: PurchaseStatus;
  paidCents: number;
  /** transactionId de Pey que liquidó la compra. */
  settledBy: string | null;
  createdAt: string;
  expiresAt: string;
  paidAt: string | null;
}

export interface OpenPurchase {
  id: string;
  stationId: string;
  stationKind: StationKind;
  offerId: string;
  offerLabel: string;
  grant: Grant;
  price: Money;
  channel: PaymentChannel;
  numRef: string;
  providerRef: ProviderRef;
  qrString: string | null;
  phoneMasked: string | null;
  phoneKey?: string | null;
  extendsActivationId: string | null;
  createdAt: Date;
  expiresAt: Date;
}

export interface ConfirmedPayment {
  transactionId: string;
  amount: Money;
  paidAt: Date;
}

/** Una compra = un cobro CoDi por una oferta de una estación. */
export class Purchase {
  private constructor(private s: PurchaseSnapshot) {}

  static open(p: OpenPurchase): Purchase {
    return new Purchase({
      id: p.id,
      stationId: p.stationId,
      stationKind: p.stationKind,
      offerId: p.offerId,
      offerLabel: p.offerLabel,
      grant: { ...p.grant },
      priceCents: p.price.cents,
      channel: p.channel,
      numRef: p.numRef,
      providerRef: { ...p.providerRef },
      qrString: p.qrString,
      phoneMasked: p.phoneMasked,
      phoneKey: p.phoneKey ?? null,
      extendsActivationId: p.extendsActivationId,
      status: 'AWAITING_PAYMENT',
      paidCents: 0,
      settledBy: null,
      createdAt: p.createdAt.toISOString(),
      expiresAt: p.expiresAt.toISOString(),
      paidAt: null,
    });
  }

  static fromSnapshot(s: PurchaseSnapshot): Purchase {
    return new Purchase(structuredClone(s));
  }

  toSnapshot(): PurchaseSnapshot {
    return structuredClone(this.s);
  }

  get id(): string {
    return this.s.id;
  }
  get stationId(): string {
    return this.s.stationId;
  }
  get stationKind(): StationKind {
    return this.s.stationKind;
  }
  get status(): PurchaseStatus {
    return this.s.status;
  }
  get grant(): Grant {
    return { ...this.s.grant };
  }
  get price(): Money {
    return Money.ofCents(this.s.priceCents);
  }
  get channel(): PaymentChannel {
    return this.s.channel;
  }
  get providerRef(): ProviderRef {
    return { ...this.s.providerRef };
  }
  get extendsActivationId(): string | null {
    return this.s.extendsActivationId;
  }
  get expiresAt(): Date {
    return new Date(this.s.expiresAt);
  }

  isExpired(now: Date): boolean {
    return this.s.status === 'AWAITING_PAYMENT' && now.getTime() > new Date(this.s.expiresAt).getTime();
  }

  /**
   * Registra un pago ya confirmado. Devuelve los hechos que provoca:
   * - PaymentConfirmed si cubre el precio (quien llama crea o extiende la activación).
   * - PaymentShort si llegó menos (no se activa nada).
   * - ExtraPaymentReceived si la compra ya estaba cerrada y llega OTRO cargo distinto:
   *   el dinero existe, pero no se vuelve a cumplir; el operador decide (devolución manual).
   * El mismo transactionId dos veces no llega aquí: lo frena el libro de cargos (ADR 0002).
   */
  applyPayment(payment: ConfirmedPayment): DomainEvent[] {
    const base = { purchaseId: this.s.id, stationId: this.s.stationId, occurredAt: payment.paidAt };
    if (this.s.status !== 'AWAITING_PAYMENT') {
      return [
        {
          type: 'ExtraPaymentReceived',
          ...base,
          transactionId: payment.transactionId,
          amount: payment.amount.cents,
        },
      ];
    }
    this.s.paidCents = payment.amount.cents;
    this.s.settledBy = payment.transactionId;
    this.s.paidAt = payment.paidAt.toISOString();
    if (!payment.amount.gte(this.price)) {
      this.s.status = 'UNDERPAID';
      return [
        {
          type: 'PaymentShort',
          ...base,
          transactionId: payment.transactionId,
          amount: payment.amount.cents,
          expected: this.s.priceCents,
        },
      ];
    }
    this.s.status = 'PAID';
    return [
      {
        type: 'PaymentConfirmed',
        ...base,
        transactionId: payment.transactionId,
        amount: payment.amount.cents,
      },
    ];
  }
}
