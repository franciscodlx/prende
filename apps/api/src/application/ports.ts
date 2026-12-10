import type { Activation } from '../domain/activation.js';
import type { DeviceCommand } from '../domain/device-command.js';
import type { DomainEvent } from '../domain/events.js';
import type { Money } from '../domain/money.js';
import type { PaymentChannel, Purchase } from '../domain/purchase.js';
import type { Station } from '../domain/station.js';

// ── Retratos de la cabina ────────────────────────────────────────────────────

export interface StoredPhoto {
  bytes: Uint8Array;
  createdAt: Date;
}

/** Una tira por activación; volver a subirla la reemplaza (reintentos de la cabina). */
export interface PhotoStore {
  put(activationId: string, bytes: Uint8Array, createdAt: Date): void;
  get(activationId: string): StoredPhoto | null;
  has(activationId: string): boolean;
  /** Borra las fotos anteriores a la fecha; devuelve cuántas. */
  deleteOlderThan(cutoff: Date): number;
}

// ── Catálogo ─────────────────────────────────────────────────────────────────

export interface StationCatalog {
  list(): Station[];
  findById(id: string): Station | null;
}

/** El catálogo que el operador edita desde /operador (iteración 5). */
export interface StationRepository extends StationCatalog {
  save(station: Station): void;
}

// ── Persistencia ─────────────────────────────────────────────────────────────
// Síncrona a propósito: SQLite embebido (ADR 0004) da transacciones reales y simples.

export interface PurchaseRepository {
  save(purchase: Purchase): void;
  findById(id: string): Purchase | null;
  findByCodiQrId(codiQrId: string): Purchase | null;
  findByProviderTransactionId(transactionId: string): Purchase | null;
  /** Compras sin pagar cuya vigencia (más un margen) aún no vence: candidatas a conciliar. */
  listPendingSince(cutoff: Date): Purchase[];
  /** Compras pagadas (completas o incompletas) entre dos momentos, por fecha de pago. */
  listSettledBetween(from: Date, to: Date): Purchase[];
  /** Compras abiertas en una estación desde cierto momento (tope anti-abuso). */
  countSince(stationId: string, since: Date): number;
  /** Cobros por notificación enviados a un mismo celular (por su huella) desde cierto momento. */
  countPushToPhoneSince(phoneKey: string, since: Date): number;
  /** La compra más reciente con esa referencia (la que trae la persona en su recibo). */
  findByNumRef(numRef: string): Purchase | null;
}

export interface ActivationRepository {
  /** Falla si la compra ya tiene activación: segunda barrera contra cumplir dos veces. */
  insert(activation: Activation): void;
  save(activation: Activation): void;
  findById(id: string): Activation | null;
  /** Por la compra original o por cualquiera de sus recargas. */
  findByPurchaseId(purchaseId: string): Activation | null;
  findActivePass(stationId: string, accessCode: string): Activation | null;
  list(limit: number): Activation[];
  /** Fallidas sin atender, las más viejas primero (iteración 6). */
  listNeedingAttention(limit: number): Activation[];
  /** En fila, esperando o en marcha en una estación, en orden de llegada (iteración 7). */
  listOpen(stationId: string): Activation[];
  /**
   * Atoradas (iteración 11): en cola con una orden de encender sin confirmar desde antes de `before`.
   * Devuelve la activación y desde cuándo espera esa orden.
   */
  listStuck(before: Date, limit: number): { activation: Activation; since: Date }[];
}

/** Bandeja de salida hacia las máquinas (ADR 0003). */
export interface CommandOutbox {
  add(command: DeviceCommand): void;
  findById(id: string): DeviceCommand | null;
  pendingFor(stationId: string): DeviceCommand[];
  markAcked(id: string, at: Date): void;
  /** Cancela las órdenes pendientes de una activación. Devuelve cuántas. */
  cancelPendingFor(activationId: string): number;
  /** Desde cuándo espera la orden pendiente más vieja de una activación (null si no hay). */
  oldestPendingFor(activationId: string): Date | null;
}

/** Libro de cargos aplicados. La clave primaria es el transactionId de Pey. */
export interface PaymentLedger {
  /** true si se registró; false si ese cargo ya estaba aplicado. */
  recordOnce(entry: {
    transactionId: string;
    purchaseId: string;
    amount: Money;
    channel: PaymentChannel;
  }): boolean;
}

/**
 * Diario de una compra (iteración 9, ADR 0014): cada paso, del cobro al resultado de la máquina,
 * incluidas las entregas repetidas del webhook que se descartaron. Solo se agrega; nunca se edita.
 */
export interface TraceEntry {
  purchaseId: string;
  at: Date;
  /** Tipo de paso: los del webhook (webhook_*, ledger_duplicate, reconciled, charge_created) o un DomainEvent. */
  step: string;
  data: Record<string, unknown>;
}

export interface PaymentTrace {
  record(entry: TraceEntry): void;
  list(purchaseId: string): TraceEntry[];
  /** Borra lo anterior a `before` (retención, ADR 0017). Devuelve cuántas líneas. */
  purgeBefore(before: Date): number;
}

/** Bandeja de entrada de webhooks: deduplica entregas por su webhook-id. */
export interface WebhookInbox {
  has(deliveryId: string): boolean;
  record(deliveryId: string, eventType: string, outcome: string): void;
  recent(limit: number): WebhookDelivery[];
}

export interface WebhookDelivery {
  deliveryId: string;
  eventType: string;
  outcome: string;
  receivedAt: string;
}

export interface UnitOfWork {
  run<T>(work: () => T): T;
}

// ── Proveedor de pagos ───────────────────────────────────────────────────────

export interface CodiCharge {
  amount: Money;
  concept: string;
  numRef: string;
  expiresInSeconds: number;
  /** Se devuelve en el webhook como metadata.externalMetadata. */
  metadata: Record<string, string>;
}

export interface ConfirmedTransaction {
  id: string;
  status: 'PENDING' | 'PAID';
  /** Monto base que recibe el negocio (sin la comisión que pagó el cliente). */
  amount: Money;
  /** Solo presente si ya se pagó. */
  paidAt?: Date;
  externalMetadata: Record<string, string>;
}

export interface PaymentGateway {
  createQr(charge: CodiCharge): Promise<{ codiQrId: string; qrString: string }>;
  sendPushNotification(
    charge: CodiCharge & { phone: string },
  ): Promise<{ transactionId: string; codiId: string }>;
  getTransaction(transactionId: string): Promise<ConfirmedTransaction | null>;
  /** Pagos más recientes de un QR (primera página de GET /transaction/codi/qr/{IDC}). */
  listQrTransactions(codiQrId: string): Promise<ConfirmedTransaction[]>;
}

/** Notificación del proveedor ya autenticada (firma válida) y traducida al lenguaje de la app. */
export type VerifiedNotification =
  | {
      kind: 'payment_received';
      deliveryId: string;
      eventType: string;
      channel: PaymentChannel;
      transactionId: string;
      codiQrId?: string;
      amount: Money;
      paidAt: Date;
      externalMetadata: Record<string, string>;
    }
  | { kind: 'other'; deliveryId: string; eventType: string };

export interface NotificationReader {
  /** Lanza InvalidSignatureError si la firma no es válida o es demasiado vieja. */
  read(rawBody: string, headers: Record<string, string | undefined>): VerifiedNotification;
}

// ── Máquinas ─────────────────────────────────────────────────────────────────

/**
 * Huella opaca de un celular: la misma para el mismo número, irreversible sin el secreto del
 * servidor. Permite topar cobros por celular sin guardar el número completo (iteración 8).
 */
export interface PhoneFingerprint {
  of(digits: string): string;
}

/** Credencial por estación: una máquina robada o clonada solo puede hablar por la suya. */
export interface DeviceAuth {
  verify(stationId: string, token: string): boolean;
}

/** ¿Hay una máquina conectada escuchando órdenes en esta estación? */
export interface DevicePresence {
  connect(stationId: string): () => void;
  isOnline(stationId: string): boolean;
}

// ── Efectos ──────────────────────────────────────────────────────────────────

export interface EventPublisher {
  publish(events: readonly DomainEvent[]): void;
}

export interface EventStream {
  subscribe(listener: (event: DomainEvent) => void): () => void;
}

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  newId(): string;
  /** Referencia numérica de 7 dígitos (numRef de CoDi). */
  numericRef(): string;
  /** Código de acceso de 6 dígitos. */
  accessCode(): string;
}
