import type { DeviceCommand } from '../../domain/device-command.js';
import { DomainError } from '../../domain/errors.js';
import type { DomainEvent } from '../../domain/events.js';
import { NotFoundError, UnauthorizedDeviceError } from '../errors.js';
import type {
  ActivationRepository,
  Clock,
  CommandOutbox,
  DeviceAuth,
  EventPublisher,
  StationCatalog,
  UnitOfWork,
} from '../ports.js';
import type { StationLine } from './station-line.js';

export interface DeviceProtocolDeps {
  catalog: StationCatalog;
  auth: DeviceAuth;
  activations: ActivationRepository;
  outbox: CommandOutbox;
  uow: UnitOfWork;
  publisher: EventPublisher;
  clock: Clock;
  /** Al terminar un uso, enciende a la siguiente persona de la fila. */
  line: Pick<StationLine, 'advance'>;
}

export type AckResult = 'ok' | 'failed';

/**
 * Lo que una máquina puede hacer (ADR 0003). Toda operación exige el token de SU estación.
 *
 * - pending: al conectar recibe las órdenes sin confirmar (entrega «al menos una vez»).
 * - ack: confirma una orden; «ok» de un activate enciende la activación (y arranca el reloj).
 * - report: avisa que terminó (o falló) lo que estaba haciendo.
 * - redeem: valida el código de un pase en la entrada.
 *
 * Todas son idempotentes: repetir un ack o un reporte no cambia nada.
 */
export class DeviceProtocol {
  constructor(private readonly deps: DeviceProtocolDeps) {}

  authenticate(stationId: string, token: string | undefined): void {
    if (!this.deps.catalog.findById(stationId)) throw new NotFoundError('Estación');
    if (!token || !this.deps.auth.verify(stationId, token)) throw new UnauthorizedDeviceError();
  }

  pending(stationId: string): DeviceCommand[] {
    return this.deps.outbox.pendingFor(stationId);
  }

  ack(stationId: string, commandId: string, result: AckResult, detail?: string): { duplicate: boolean } {
    const { outbox, activations, clock } = this.deps;
    let events: DomainEvent[] = [];
    const duplicate = this.deps.uow.run(() => {
      const command = outbox.findById(commandId);
      if (command?.stationId !== stationId) throw new NotFoundError('Orden');
      if (command.status === 'ACKED') return true;
      // Cancelada por el operador (ADR 0016): la persona ya fue atendida; no se enciende nada.
      if (command.status === 'CANCELLED') return true;
      const now = clock.now();
      outbox.markAcked(command.id, now);
      const activation = activations.findById(command.activationId);
      if (!activation) return false;
      if (command.action === 'activate') {
        events = result === 'ok' ? activation.start(now) : activation.finish('failed', now, detail);
      } else if (result === 'failed') {
        // La recarga se cobró pero la máquina no la aplicó: queda visible para el operador.
        events = activation.finish('failed', now, detail ?? 'la máquina no aplicó la recarga');
      }
      activations.save(activation);
      if (activation.isFinished()) events.push(...this.deps.line.advance(stationId));
      return false;
    });
    this.deps.publisher.publish(events);
    return { duplicate };
  }

  report(stationId: string, activationId: string, outcome: 'done' | 'failed', detail?: string): void {
    let events: DomainEvent[] = [];
    this.deps.uow.run(() => {
      const activation = this.deps.activations.findById(activationId);
      if (activation?.stationId !== stationId) throw new NotFoundError('Activación');
      if (activation.status === 'QUEUED' || activation.status === 'WAITING') {
        throw new DomainError('INVALID_TRANSITION', 'Confirma la orden antes de reportar el resultado');
      }
      events = activation.finish(outcome, this.deps.clock.now(), detail);
      this.deps.activations.save(activation);
      if (events.length > 0) events.push(...this.deps.line.advance(stationId));
    });
    this.deps.publisher.publish(events);
  }

  redeem(stationId: string, code: string): { remaining: number } {
    let events: DomainEvent[] = [];
    const remaining = this.deps.uow.run(() => {
      const pass = /^\d{6}$/.test(code) ? this.deps.activations.findActivePass(stationId, code) : null;
      if (!pass) throw new DomainError('INVALID_CODE', 'Código no válido para esta entrada');
      events = pass.redeem(this.deps.clock.now());
      this.deps.activations.save(pass);
      return pass.toSnapshot().remaining ?? 0;
    });
    this.deps.publisher.publish(events);
    return { remaining };
  }
}
