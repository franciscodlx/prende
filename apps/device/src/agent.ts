export type Kind = 'print' | 'photo' | 'time' | 'locker' | 'session';

/** Orden tal como llega por el stream (ver toWire en la API). */
export interface Command {
  id: string;
  activationId: string;
  action: 'activate' | 'extend';
  kind: Kind;
  label: string;
  grant: { quantity: number; unit: string };
  endsAt: string | null;
}

/** Hardware (o su simulación). Lanzar un error = la máquina no pudo; se reporta como fallo. */
export interface Machine {
  /** Enciende lo comprado. Para tiempo de uso, solo enciende: el reloj lo lleva el agente. */
  activate(command: Command): Promise<void>;
  /** Apaga (fin del tiempo de uso). */
  stop(activationId: string): Promise<void>;
}

export interface ServerApi {
  ack(commandId: string, result: 'ok' | 'failed', detail?: string): Promise<void>;
  report(activationId: string, outcome: 'done' | 'failed', detail?: string): Promise<void>;
}

/** Ids ya ejecutados: sobrevive reinicios para que una orden reentregada no se cumpla dos veces. */
export interface SeenStore {
  has(id: string): boolean;
  add(id: string): void;
}

export interface Timers {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export type Log = (message: string) => void;

/**
 * Cerebro de la máquina, sin red ni hardware (se inyectan). Garantías:
 * - Ejecuta cada orden UNA vez aunque el servidor la reentregue (dedupe por id persistente).
 * - Confirma (ack) después de encender: si se cae antes, el servidor la reentrega.
 * - Tiempo de uso: apaga sola al llegar endsAt; una recarga recorre la hora de apagado.
 */
export class DeviceAgent {
  private readonly timers = new Map<string, unknown>();
  /** Hora de apagado (ms) de cada uso de tiempo en marcha. */
  private readonly ends = new Map<string, number>();

  constructor(
    private readonly machine: Machine,
    private readonly server: ServerApi,
    private readonly seen: SeenStore,
    private readonly clock: Timers,
    private readonly log: Log,
  ) {}

  async handle(command: Command): Promise<void> {
    if (this.seen.has(command.id)) {
      // Ya se cumplió; quizá se perdió el ack. Se repite el ack (idempotente en el servidor).
      await this.server.ack(command.id, 'ok');
      return;
    }
    if (command.action === 'extend') {
      this.seen.add(command.id);
      // Si el servidor ya conoce la hora de fin, manda; si la recarga llegó antes de encender
      // (endsAt nulo), se suma a la hora de apagado que lleva el agente.
      const current = this.ends.get(command.activationId);
      const endsAt =
        command.endsAt ??
        (current === undefined ? null : new Date(current + command.grant.quantity * 60_000).toISOString());
      if (endsAt) this.scheduleStop(command.activationId, endsAt);
      this.log(`Recarga: +${command.label}. Nueva hora de fin: ${clockText(endsAt)}`);
      await this.server.ack(command.id, 'ok');
      return;
    }

    this.log(`Pago confirmado → encendiendo: ${command.label}`);
    try {
      await this.machine.activate(command);
    } catch (error) {
      this.seen.add(command.id);
      const detail = error instanceof Error ? error.message : 'falla de la máquina';
      this.log(`La máquina falló: ${detail}`);
      await this.server.ack(command.id, 'failed', detail);
      return;
    }
    this.seen.add(command.id);
    await this.server.ack(command.id, 'ok');

    if (command.kind === 'time') {
      // El servidor fija endsAt al recibir el ack: se calcula igual aquí para no esperar otra ida y vuelta.
      const endsAt = new Date(this.clock.now() + command.grant.quantity * 60_000).toISOString();
      this.scheduleStop(command.activationId, endsAt);
      this.log(`En marcha hasta las ${clockText(endsAt)}`);
      return;
    }
    await this.server.report(command.activationId, 'done');
    this.log('Listo.');
  }

  private scheduleStop(activationId: string, endsAt: string): void {
    const previous = this.timers.get(activationId);
    if (previous !== undefined) this.clock.clearTimeout(previous);
    const at = new Date(endsAt).getTime();
    this.ends.set(activationId, at);
    const ms = Math.max(0, at - this.clock.now());
    this.timers.set(
      activationId,
      this.clock.setTimeout(() => {
        this.timers.delete(activationId);
        this.ends.delete(activationId);
        void this.finishTimed(activationId);
      }, ms),
    );
  }

  private async finishTimed(activationId: string): Promise<void> {
    try {
      await this.machine.stop(activationId);
      await this.server.report(activationId, 'done');
      this.log('Tiempo terminado: apagado.');
    } catch (error) {
      await this.server.report(activationId, 'failed', error instanceof Error ? error.message : 'no apagó');
    }
  }
}

function clockText(iso: string | null): string {
  return iso ? new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : '—';
}
