import type { WebhookDelivery, WebhookInbox } from '../ports.js';

/** Aviso que llegó a /webhooks/pey pero no pasó la firma: casi siempre, secreto o reloj mal puestos. */
export interface RejectedDelivery {
  at: string;
  reason: string;
}

export interface PaymentDiagnostics {
  deliveries: WebhookDelivery[];
  lastReconcile: { at: string; checked: number; applied: number; failed: number } | null;
  /** Los más recientes primero (iteración 10). En memoria: se pierden al reiniciar. */
  rejected: RejectedDelivery[];
}

/** «Prueba las notificaciones del banco antes de la demo»: lo que el operador necesita ver para confiar. */
export class GetPaymentDiagnostics {
  private last: PaymentDiagnostics['lastReconcile'] = null;
  private readonly rejected: RejectedDelivery[] = [];

  constructor(private readonly inbox: WebhookInbox) {}

  recordReconcile(at: Date, r: { checked: number; applied: number; failed: number }): void {
    this.last = { at: at.toISOString(), ...r };
  }

  /** Un aviso con firma inválida (ADR 0015): no se procesa, pero el operador debe saber que llegó. */
  recordRejected(at: Date, reason: string): void {
    this.rejected.unshift({ at: at.toISOString(), reason });
    this.rejected.length = Math.min(this.rejected.length, 20);
  }

  execute(limit = 15): PaymentDiagnostics {
    return { deliveries: this.inbox.recent(limit), lastReconcile: this.last, rejected: [...this.rejected] };
  }
}
