import { DomainError } from './errors.js';
import type { DomainEvent } from './events.js';
import { deliveryModeOf, isExtendable, type DeliveryMode, type Grant, type StationKind } from './station.js';

/**
 * Lo que el pago «enciende». Ciclo de vida:
 *
 *   push (imprime, retrato, tiempo, casillero)        pass (acceso por sesión)
 *   QUEUED ──máquina confirma──▶ RUNNING                RUNNING (código emitido)
 *   RUNNING ──máquina termina──▶ DONE | FAILED          RUNNING ──última entrada──▶ DONE
 *
 *   tiempo de uso con la máquina ocupada (iteración 7):
 *   WAITING ──se libera la máquina──▶ QUEUED ──▶ …
 *
 * El tiempo de uso empieza a contar cuando la máquina confirma que encendió, no cuando se paga:
 * si la máquina tarda o estaba ocupada, la persona no pierde minutos.
 */
export type ActivationStatus = 'WAITING' | 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';

export interface ActivationSnapshot {
  id: string;
  stationId: string;
  kind: StationKind;
  mode: DeliveryMode;
  /** Total comprado (crece con las recargas de tiempo). */
  grant: Grant;
  /** Solo pass: entradas que quedan. */
  remaining: number | null;
  /** Solo pass: código de 6 dígitos que se teclea o escanea en la entrada. */
  accessCode: string | null;
  status: ActivationStatus;
  /** Compra original y recargas, en orden. */
  purchaseIds: string[];
  createdAt: string;
  startedAt: string | null;
  /** Solo tiempo de uso. */
  endsAt: string | null;
  finishedAt: string | null;
  detail: string | null;
  /** Intentos de encender (1 = el original). Ausente en datos anteriores a la iteración 6. */
  attempts?: number;
  /** Falla atendida por el operador (devolución, entrega a mano…). */
  resolution?: { note: string; at: string } | null;
}

/** Original + 2 reintentos: si la máquina falla tres veces, el problema no se arregla reintentando. */
export const MAX_ATTEMPTS = 3;

export interface CreateActivation {
  id: string;
  purchaseId: string;
  stationId: string;
  kind: StationKind;
  grant: Grant;
  /** Requerido para estaciones de tipo pass. */
  accessCode?: string;
  now: Date;
}

const MINUTE = 60_000;

/**
 * Si la máquina no reporta el fin de un uso de tiempo, la fila no se queda atorada: pasado este
 * margen tras la hora de fin, la máquina se considera libre.
 */
export const STALE_AFTER_MS = 2 * MINUTE;

export class Activation {
  private constructor(private s: ActivationSnapshot) {}

  static create(input: CreateActivation): { activation: Activation; events: DomainEvent[] } {
    const mode = deliveryModeOf(input.kind);
    if (mode === 'pass' && !/^\d{6}$/.test(input.accessCode ?? '')) {
      throw new DomainError('INVALID_CODE', 'Un acceso por sesión necesita un código de 6 dígitos');
    }
    const now = input.now.toISOString();
    const activation = new Activation({
      id: input.id,
      stationId: input.stationId,
      kind: input.kind,
      mode,
      grant: { ...input.grant },
      remaining: mode === 'pass' ? input.grant.quantity : null,
      accessCode: mode === 'pass' ? (input.accessCode ?? null) : null,
      status: mode === 'pass' ? 'RUNNING' : 'QUEUED',
      purchaseIds: [input.purchaseId],
      createdAt: now,
      startedAt: mode === 'pass' ? now : null,
      endsAt: null,
      finishedAt: null,
      detail: null,
      attempts: 1,
      resolution: null,
    });
    const base = activation.base(input.now);
    const events: DomainEvent[] =
      mode === 'pass'
        ? [{ type: 'PassIssued', ...base, remaining: input.grant.quantity }]
        : [{ type: 'ActivationQueued', ...base }];
    return { activation, events };
  }

  static fromSnapshot(s: ActivationSnapshot): Activation {
    return new Activation(structuredClone(s));
  }

  toSnapshot(): ActivationSnapshot {
    return structuredClone(this.s);
  }

  get id(): string {
    return this.s.id;
  }
  get stationId(): string {
    return this.s.stationId;
  }
  get kind(): StationKind {
    return this.s.kind;
  }
  get status(): ActivationStatus {
    return this.s.status;
  }
  get grant(): Grant {
    return { ...this.s.grant };
  }
  get endsAt(): Date | null {
    return this.s.endsAt ? new Date(this.s.endsAt) : null;
  }
  get purchaseId(): string {
    return this.s.purchaseIds[0] ?? '';
  }

  isFinished(): boolean {
    return this.s.status === 'DONE' || this.s.status === 'FAILED';
  }

  /**
   * La máquina está ocupada: espera en la fila sin mandar orden. Solo antes de que salga la orden
   * (quien llama decide antes de emitirla).
   */
  wait(now: Date): DomainEvent[] {
    if (this.s.mode !== 'push' || this.s.status !== 'QUEUED') {
      throw new DomainError('INVALID_TRANSITION', 'Solo espera en fila lo que aún no se manda a la máquina');
    }
    this.s.status = 'WAITING';
    return [{ type: 'ActivationWaiting', ...this.base(now) }];
  }

  /** Le toca: sale de la fila. Quien llama agrega la orden de encender. */
  release(now: Date): DomainEvent[] {
    if (this.s.status !== 'WAITING') return [];
    this.s.status = 'QUEUED';
    return [{ type: 'ActivationQueued', ...this.base(now) }];
  }

  /**
   * ¿Tiene la máquina tomada? Una orden ya enviada (QUEUED) la ocupa hasta que la máquina responda;
   * un uso en marcha, hasta su hora de fin más un margen por si la máquina no avisa.
   */
  occupies(now: Date): boolean {
    if (this.s.mode !== 'push') return false;
    if (this.s.status === 'QUEUED') return true;
    if (this.s.status !== 'RUNNING') return false;
    if (!this.s.endsAt) return true;
    return new Date(this.s.endsAt).getTime() + STALE_AFTER_MS > now.getTime();
  }

  /** Hora estimada en que deja libre la máquina (null si no la ocupa). */
  estimatedFreeAt(now: Date): Date | null {
    if (!this.occupies(now)) return null;
    if (this.s.endsAt) return new Date(Math.max(new Date(this.s.endsAt).getTime(), now.getTime()));
    return new Date(now.getTime() + this.minutes() * MINUTE);
  }

  /** Minutos comprados (para estimar la fila). */
  minutes(): number {
    return this.s.kind === 'time' ? this.s.grant.quantity : 0;
  }

  get createdAt(): Date {
    return new Date(this.s.createdAt);
  }

  /** La máquina confirmó que encendió. Repetir la confirmación no cambia nada. */
  start(now: Date): DomainEvent[] {
    if (this.s.mode !== 'push') throw new DomainError('INVALID_TRANSITION', 'Un pase no se enciende');
    if (this.s.status !== 'QUEUED') return [];
    this.s.status = 'RUNNING';
    this.s.startedAt = now.toISOString();
    if (this.s.kind === 'time') {
      this.s.endsAt = new Date(now.getTime() + this.s.grant.quantity * MINUTE).toISOString();
    }
    return [{ type: 'ActivationStarted', ...this.base(now), endsAt: this.s.endsAt }];
  }

  /** La máquina terminó (o falló). Idempotente: una activación terminada no se reabre. */
  finish(outcome: 'done' | 'failed', now: Date, detail?: string): DomainEvent[] {
    if (this.isFinished()) return [];
    this.s.status = outcome === 'done' ? 'DONE' : 'FAILED';
    this.s.finishedAt = now.toISOString();
    this.s.detail = detail ?? null;
    return outcome === 'done'
      ? [{ type: 'ActivationCompleted', ...this.base(now) }]
      : [{ type: 'ActivationFailed', ...this.base(now), reason: detail ?? 'sin detalle' }];
  }

  /**
   * La máquina nunca confirmó la orden (se desconectó tras el pago). El operador la da por fallida para
   * atenderla; quien llama cancela la orden pendiente para que no se ejecute al reconectar (ADR 0016).
   */
  giveUp(now: Date): DomainEvent[] {
    if (this.s.mode !== 'push' || this.s.status !== 'QUEUED') {
      throw new DomainError(
        'INVALID_TRANSITION',
        'Solo se da por fallida una orden que la máquina no confirmó',
      );
    }
    return this.finish('failed', now, 'la máquina no confirmó la orden a tiempo');
  }

  get attempts(): number {
    return this.s.attempts ?? 1;
  }

  /** Falló, nadie la ha atendido: aparece en «Requieren atención». */
  needsAttention(): boolean {
    return this.s.status === 'FAILED' && !this.s.resolution;
  }

  canRetry(): boolean {
    return this.needsAttention() && this.s.mode === 'push' && this.attempts < MAX_ATTEMPTS;
  }

  /**
   * El operador manda encender otra vez lo que ya se pagó (iteración 6, ADR 0011). Vuelve a QUEUED
   * con el total comprado: el tiempo de uso cuenta completo desde el nuevo encendido. Quien llama
   * agrega una orden NUEVA a la bandeja de salida; la máquina deduplica por id de orden, así que el
   * reintento se ejecuta y la orden fallida no se repite.
   */
  retry(now: Date): DomainEvent[] {
    if (!this.canRetry()) {
      throw new DomainError(
        'INVALID_TRANSITION',
        this.attempts >= MAX_ATTEMPTS
          ? `Ya se intentó ${MAX_ATTEMPTS} veces: atiéndela a mano`
          : 'Solo se reintenta una activación fallida y sin atender',
      );
    }
    this.s.attempts = this.attempts + 1;
    this.s.status = 'QUEUED';
    this.s.startedAt = null;
    this.s.endsAt = null;
    this.s.finishedAt = null;
    this.s.detail = null;
    return [{ type: 'ActivationRetried', ...this.base(now), attempt: this.s.attempts }];
  }

  /** Falla atendida fuera de la máquina. La nota la ve quien pagó, en su recibo. */
  resolve(note: string, now: Date): DomainEvent[] {
    if (!this.needsAttention()) {
      throw new DomainError('INVALID_TRANSITION', 'Solo se atiende una activación fallida y sin atender');
    }
    const clean = note.trim();
    if (clean.length < 3)
      throw new DomainError('INVALID_TRANSITION', 'Escribe qué se hizo (mínimo 3 letras)');
    this.s.resolution = { note: clean, at: now.toISOString() };
    return [{ type: 'ActivationResolved', ...this.base(now), note: clean }];
  }

  canExtend(): boolean {
    return isExtendable(this.s.kind) && !this.isFinished();
  }

  /**
   * Recarga de tiempo pagada mientras la máquina corre. Si aún no encendía, se suma al total;
   * si ya corre, se recorre la hora de fin.
   */
  extend(purchaseId: string, minutes: number, now: Date): DomainEvent[] {
    if (!this.canExtend()) {
      throw new DomainError('NOT_EXTENDABLE', 'Este uso ya terminó o no se puede extender');
    }
    if (this.s.purchaseIds.includes(purchaseId)) return [];
    this.s.purchaseIds.push(purchaseId);
    this.s.grant = { ...this.s.grant, quantity: this.s.grant.quantity + minutes };
    if (this.s.endsAt) {
      // Si el tiempo ya se había agotado (sin que la máquina reportara fin), la recarga cuenta desde ahora.
      const from = Math.max(new Date(this.s.endsAt).getTime(), now.getTime());
      this.s.endsAt = new Date(from + minutes * MINUTE).toISOString();
    }
    return [{ type: 'ActivationExtended', ...this.base(now), addedMinutes: minutes, endsAt: this.s.endsAt }];
  }

  /** Entrada con el código del pase. Cada entrada consume una; la última cierra el pase. */
  redeem(now: Date): DomainEvent[] {
    if (this.s.mode !== 'pass' || this.s.status !== 'RUNNING' || !this.s.remaining) {
      throw new DomainError('INVALID_CODE', 'El código ya no tiene entradas');
    }
    this.s.remaining -= 1;
    const events: DomainEvent[] = [{ type: 'PassRedeemed', ...this.base(now), remaining: this.s.remaining }];
    if (this.s.remaining === 0) events.push(...this.finish('done', now));
    return events;
  }

  /** Segundos que quedan (solo tiempo de uso en marcha). */
  remainingSeconds(now: Date): number | null {
    if (!this.s.endsAt || this.s.status !== 'RUNNING') return null;
    return Math.max(0, Math.ceil((new Date(this.s.endsAt).getTime() - now.getTime()) / 1000));
  }

  private base(now: Date) {
    return {
      purchaseId: this.purchaseId,
      stationId: this.s.stationId,
      activationId: this.s.id,
      occurredAt: now,
    };
  }
}
