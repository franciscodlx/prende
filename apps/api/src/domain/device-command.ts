import type { Grant, StationKind } from './station.js';

/**
 * Orden para una máquina. Se guarda en la misma transacción que el pago (bandeja de salida) y
 * se entrega «al menos una vez»: al conectar, la máquina recibe todo lo PENDING. La máquina
 * deduplica por `id` y confirma con un ack; así un corte de red no pierde ni duplica activaciones.
 */
export type CommandAction = 'activate' | 'extend';

export interface CommandPayload {
  kind: StationKind;
  label: string;
  grant: Grant;
  /** Solo tiempo de uso ya en marcha (extend). */
  endsAt: string | null;
}

export interface DeviceCommand {
  id: string;
  stationId: string;
  activationId: string;
  action: CommandAction;
  payload: CommandPayload;
  /** CANCELLED: el operador dio la activación por fallida; la máquina ya no la recibe (ADR 0016). */
  status: 'PENDING' | 'ACKED' | 'CANCELLED';
  createdAt: Date;
  ackedAt: Date | null;
}
