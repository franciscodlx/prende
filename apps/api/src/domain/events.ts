/**
 * Hechos del dominio. Alimentan las pantallas en vivo (SSE) y el canal de la máquina.
 * Todos llevan purchaseId y stationId para que cada pantalla filtre solo lo suyo.
 * Los montos van en centavos.
 */
interface Base {
  purchaseId: string;
  stationId: string;
  occurredAt: Date;
}

interface ActivationBase extends Base {
  activationId: string;
}

export type DomainEvent =
  | (Base & { type: 'PaymentConfirmed'; transactionId: string; amount: number })
  | (Base & { type: 'PaymentShort'; transactionId: string; amount: number; expected: number })
  | (Base & { type: 'ExtraPaymentReceived'; transactionId: string; amount: number })
  | (ActivationBase & { type: 'ActivationQueued' })
  | (ActivationBase & { type: 'ActivationWaiting' })
  | (ActivationBase & { type: 'ActivationStarted'; endsAt: string | null })
  | (ActivationBase & { type: 'ActivationExtended'; addedMinutes: number; endsAt: string | null })
  | (ActivationBase & { type: 'ActivationCompleted' })
  | (ActivationBase & { type: 'ActivationFailed'; reason: string })
  | (ActivationBase & { type: 'PassIssued'; remaining: number })
  | (ActivationBase & { type: 'PassRedeemed'; remaining: number })
  | (ActivationBase & { type: 'CommandIssued'; commandId: string })
  | (ActivationBase & { type: 'PhotoAttached' })
  | (ActivationBase & { type: 'ActivationRetried'; attempt: number })
  | (ActivationBase & { type: 'ActivationResolved'; note: string });

export type DomainEventType = DomainEvent['type'];
