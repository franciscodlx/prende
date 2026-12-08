import type { Activation } from '../../domain/activation.js';
import type { CommandAction, DeviceCommand } from '../../domain/device-command.js';
import type { DomainEvent } from '../../domain/events.js';
import { describeGrant, type Grant } from '../../domain/station.js';
import type { Clock, CommandOutbox, IdGenerator } from '../ports.js';

/**
 * Única forma de mandarle algo a una máquina: una orden en la bandeja de salida (ADR 0003), dentro de
 * la misma transacción que el cambio que la motiva. La usan el pago (encender, recargar) y el operador
 * (reintentar). Cada orden lleva id nuevo: la máquina deduplica por id.
 */
export function issueCommand(
  deps: { outbox: CommandOutbox; ids: IdGenerator; clock: Clock },
  activation: Activation,
  action: CommandAction,
  grant: Grant = activation.grant,
): DomainEvent[] {
  const now = deps.clock.now();
  const command: DeviceCommand = {
    id: deps.ids.newId(),
    stationId: activation.stationId,
    activationId: activation.id,
    action,
    payload: {
      kind: activation.kind,
      label: describeGrant(grant),
      grant,
      endsAt: activation.endsAt?.toISOString() ?? null,
    },
    status: 'PENDING',
    createdAt: now,
    ackedAt: null,
  };
  deps.outbox.add(command);
  return [
    {
      type: 'CommandIssued',
      purchaseId: activation.purchaseId,
      stationId: activation.stationId,
      activationId: activation.id,
      commandId: command.id,
      occurredAt: now,
    },
  ];
}
