import type { DomainEvent } from '../../domain/events.js';
import { Money } from '../../domain/money.js';
import { describeGrant, type StationKind } from '../../domain/station.js';
import { NotFoundError } from '../errors.js';
import type {
  ActivationRepository,
  Clock,
  DevicePresence,
  EventPublisher,
  PurchaseRepository,
  StationCatalog,
  UnitOfWork,
} from '../ports.js';
import type { StationLine } from './station-line.js';

export interface AttentionItem {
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
  line: Pick<StationLine, 'admit'>;
}

/**
 * «Requieren atención» (ADR 0011): personas que pagaron y la máquina no cumplió. El operador
 * reintenta (orden nueva, sin cobro nuevo) o la atiende a mano y deja nota para el recibo.
 */
export class AttendFailures {
  constructor(private readonly deps: AttentionDeps) {}

  list(): AttentionItem[] {
    const { catalog, activations, purchases, presence } = this.deps;
    return activations.listNeedingAttention(100).map((a) => {
      const s = a.toSnapshot();
      const bought = s.purchaseIds.flatMap((id) => purchases.findById(id) ?? []);
      const paid = Money.ofCents(bought.reduce((sum, p) => sum + p.toSnapshot().paidCents, 0));
      return {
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
    });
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
