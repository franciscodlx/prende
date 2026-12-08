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
 * El tiempo de uso empieza a contar cuando la máquina confirma que encendió, no cuando se paga:
 * si la máquina tarda o estaba ocupada, la persona no pierde minutos.
 */
export type ActivationStatus = 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';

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
}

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
