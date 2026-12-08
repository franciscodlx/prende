import type { Activation } from '../../domain/activation.js';
import type { DomainEvent } from '../../domain/events.js';
import { isExclusive } from '../../domain/station.js';
import type {
  ActivationRepository,
  Clock,
  CommandOutbox,
  EventPublisher,
  IdGenerator,
  StationCatalog,
  UnitOfWork,
} from '../ports.js';
import { issueCommand } from './issue-command.js';

/** Cuántas personas pueden esperar en la fila de una máquina antes de dejar de vender. */
export const MAX_WAITING = 5;

export interface LineInfo {
  /** Alguien la está usando (o ya se le mandó la orden). */
  busy: boolean;
  /** Hora estimada en que quedaría libre para quien pague ahora. */
  freeAt: string | null;
  /** Personas que ya pagaron y esperan su turno. */
  waiting: number;
  full: boolean;
}

export interface LineSpot {
  /** 1 = la siguiente en encender. */
  position: number;
  /** Hora estimada en que enciende. */
  startsAt: string;
}

export interface StationLineDeps {
  catalog: StationCatalog;
  activations: ActivationRepository;
  outbox: CommandOutbox;
  ids: IdGenerator;
  clock: Clock;
  uow: UnitOfWork;
  publisher: EventPublisher;
}

/**
 * Fila de las máquinas de una sola persona a la vez (iteración 7, ADR 0012). La fila vive en el
 * servidor: la orden de encender de quien espera no sale hasta que la máquina queda libre, así la
 * máquina nunca recibe dos usos encimados y la persona sabe su lugar y hora estimada.
 *
 * admit y advance se llaman DENTRO de la UnitOfWork de quien cambia la activación; sweep es el
 * barrido periódico que destraba la fila si una máquina nunca avisó que terminó.
 */
export class StationLine {
  constructor(private readonly deps: StationLineDeps) {}

  /** Recién pagada (o reintentada): enciende si la máquina está libre; si no, a la fila. */
  admit(activation: Activation): DomainEvent[] {
    if (!isExclusive(activation.kind)) return issueCommand(this.deps, activation, 'activate');
    const now = this.deps.clock.now();
    const others = this.deps.activations.listOpen(activation.stationId).filter((a) => a.id !== activation.id);
    const blocked = others.some((a) => a.occupies(now) || a.status === 'WAITING');
    if (!blocked) return issueCommand(this.deps, activation, 'activate');
    const events = activation.wait(now);
    this.deps.activations.save(activation);
    return events;
  }

  /** Si la máquina quedó libre, enciende a la siguiente persona de la fila. */
  advance(stationId: string): DomainEvent[] {
    const station = this.deps.catalog.findById(stationId);
    if (!station || !isExclusive(station.kind)) return [];
    const now = this.deps.clock.now();
    const open = this.deps.activations.listOpen(stationId);
    if (open.some((a) => a.occupies(now))) return [];
    const next = open.find((a) => a.status === 'WAITING');
    if (!next) return [];
    const events = next.release(now);
    this.deps.activations.save(next);
    return [...events, ...issueCommand(this.deps, next, 'activate')];
  }

  /** Barrido periódico: destraba filas de máquinas que no reportaron fin. */
  sweep(): number {
    let events: DomainEvent[] = [];
    this.deps.uow.run(() => {
      events = this.deps.catalog
        .list()
        .filter((s) => isExclusive(s.kind))
        .flatMap((s) => this.advance(s.id));
    });
    this.deps.publisher.publish(events);
    return events.filter((e) => e.type === 'CommandIssued').length;
  }

  /** Lo que ve quien está por pagar. Sin datos de nadie: solo ocupación y conteo. */
  info(stationId: string): LineInfo | null {
    const station = this.deps.catalog.findById(stationId);
    if (!station || !isExclusive(station.kind)) return null;
    const now = this.deps.clock.now();
    const open = this.deps.activations.listOpen(stationId);
    const waiting = open.filter((a) => a.status === 'WAITING');
    const busy = open.some((a) => a.occupies(now));
    const freeAt = busy || waiting.length > 0 ? this.freeAfter(open, waiting.length, now) : null;
    return {
      busy,
      freeAt: freeAt?.toISOString() ?? null,
      waiting: waiting.length,
      full: waiting.length >= MAX_WAITING,
    };
  }

  /** Lugar y hora estimada de una activación en fila (null si no está esperando). */
  spot(activation: Activation): LineSpot | null {
    if (activation.status !== 'WAITING') return null;
    const now = this.deps.clock.now();
    const open = this.deps.activations.listOpen(activation.stationId);
    const waiting = open.filter((a) => a.status === 'WAITING');
    const index = waiting.findIndex((a) => a.id === activation.id);
    if (index < 0) return null;
    return { position: index + 1, startsAt: this.freeAfter(open, index, now).toISOString() };
  }

  /** Hora estimada en que se libera la máquina tras quien la ocupa y las primeras `ahead` personas. */
  private freeAfter(open: Activation[], ahead: number, now: Date): Date {
    const current = open
      .map((a) => a.estimatedFreeAt(now))
      .reduce<number>((latest, at) => Math.max(latest, at?.getTime() ?? 0), now.getTime());
    const queued = open
      .filter((a) => a.status === 'WAITING')
      .slice(0, ahead)
      .reduce((sum, a) => sum + a.minutes() * 60_000, 0);
    return new Date(current + queued);
  }
}
