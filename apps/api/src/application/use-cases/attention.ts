import type { Activation } from '../../domain/activation.js';
import type { DomainEvent } from '../../domain/events.js';
import { Money } from '../../domain/money.js';
import { describeGrant, type StationKind } from '../../domain/station.js';
import { NotFoundError } from '../errors.js';
import type {
  ActivationRepository,
  Clock,
  CommandOutbox,
  DevicePresence,
  EventPublisher,
  PurchaseRepository,
  StationCatalog,
  UnitOfWork,
} from '../ports.js';
import type { StationLine } from './station-line.js';

export interface AttentionItem {
  /** failed: la máquina reportó una falla · stuck: la máquina no ha confirmado la orden (ADR 0016). */
  reason: 'failed' | 'stuck';
  /** stuck: desde cuándo espera la orden sin confirmar. */
  waitingSince: string | null;
  activationId: string;
  purchaseId: string;
  stationId: string;
  stationName: string;
  kind: StationKind;
  grantText: string;
  /** Lo que pagó la persona (compra original y recargas). */
  paid: number;
  paidText: string;
  numRef: string;
  failedAt: string | null;
  detail: string | null;
  attempts: number;
  canRetry: boolean;
  stationOnline: boolean;
}

export interface AttentionDeps {
  catalog: StationCatalog;
  activations: ActivationRepository;
  purchases: PurchaseRepository;
  presence: DevicePresence;
  uow: UnitOfWork;
  publisher: EventPublisher;
  clock: Clock;
  /** El reintento respeta la fila: si la máquina está ocupada, espera su turno. */
  line: Pick<StationLine, 'admit' | 'advance'>;
  outbox: CommandOutbox;
  /** Segundos sin confirmar para considerar atorada una orden. */
  stuckAfterSeconds: number;
}

/**
 * «Requieren atención» (ADR 0011): personas que pagaron y la máquina no cumplió. El operador
 * reintenta (orden nueva, sin cobro nuevo) o la atiende a mano y deja nota para el recibo.
 */
export class AttendFailures {
  constructor(private readonly deps: AttentionDeps) {}

  list(): AttentionItem[] {
    const { activations, clock } = this.deps;
    const before = new Date(clock.now().getTime() - this.deps.stuckAfterSeconds * 1000);
    // Primero lo atorado: la persona sigue esperando frente a la máquina.
    const stuck = activations
      .listStuck(before, 50)
      .map(({ activation, since }) => this.item(activation, 'stuck', since));
    const failed = activations.listNeedingAttention(100).map((a) => this.item(a, 'failed', null));
    return [...stuck, ...failed];
  }

  private item(a: Activation, reason: AttentionItem['reason'], since: Date | null): AttentionItem {
    const { catalog, purchases, presence } = this.deps;
    const s = a.toSnapshot();
    const bought = s.purchaseIds.flatMap((id) => purchases.findById(id) ?? []);
    const paid = Money.ofCents(bought.reduce((sum, p) => sum + p.toSnapshot().paidCents, 0));
    return {
      reason,
      waitingSince: since?.toISOString() ?? null,
      activationId: s.id,
      purchaseId: a.purchaseId,
      stationId: s.stationId,
      stationName: catalog.findById(s.stationId)?.name ?? s.stationId,
      kind: s.kind,
      grantText: describeGrant(s.grant),
      paid: paid.toPesos(),
      paidText: paid.format(),
      numRef: bought[0]?.toSnapshot().numRef ?? '',
      failedAt: s.finishedAt,
      detail: s.detail,
      attempts: a.attempts,
      canRetry: a.canRetry(),
      stationOnline: presence.isOnline(s.stationId),
    };
  }

  /**
   * La máquina no confirmó: se da por fallida y su orden pendiente se CANCELA, para que no se ejecute
   * si la máquina se reconecta después de que el operador ya atendió a la persona (ADR 0016). Desde
   * ahí sigue el camino normal: reintentar (orden nueva) o atender con nota.
   */
  giveUp(activationId: string): void {
    let events: DomainEvent[] = [];
    this.deps.uow.run(() => {
      const activation = this.deps.activations.findById(activationId);
      if (!activation) throw new NotFoundError('Activación');
      events = activation.giveUp(this.deps.clock.now());
      this.deps.activations.save(activation);
      this.deps.outbox.cancelPendingFor(activation.id);
      events.push(...this.deps.line.advance(activation.stationId));
    });
    this.deps.publisher.publish(events);
  }

  retry(activationId: string): void {
    let events: DomainEvent[] = [];
    this.deps.uow.run(() => {
      const activation = this.deps.activations.findById(activationId);
      if (!activation) throw new NotFoundError('Activación');
      events = activation.retry(this.deps.clock.now());
      this.deps.activations.save(activation);
      events.push(...this.deps.line.admit(activation));
    });
    this.deps.publisher.publish(events);
  }

  resolve(activationId: string, note: string): void {
    let events: DomainEvent[] = [];
    this.deps.uow.run(() => {
      const activation = this.deps.activations.findById(activationId);
      if (!activation) throw new NotFoundError('Activación');
      events = activation.resolve(note, this.deps.clock.now());
      this.deps.activations.save(activation);
    });
    this.deps.publisher.publish(events);
  }
}
