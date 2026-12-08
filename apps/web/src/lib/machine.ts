import type { MachineCommand } from '../api';

/**
 * Lógica pura de la máquina virtual (misma semántica que el agente de apps/device):
 * dedupe por id, una sola ejecución, apagado por reloj y recargas.
 */
export type MachineState =
  | { phase: 'idle' }
  | { phase: 'working'; command: MachineCommand }
  | { phase: 'timed'; activationId: string; label: string; endsAt: number }
  | { phase: 'finished'; label: string; kind: MachineCommand['kind'] };

export interface Seen {
  has(id: string): boolean;
  add(id: string): void;
}

/** Ids cumplidos en localStorage: recargar la página no vuelve a encender. */
export function storageSeen(stationId: string, storage: Storage = localStorage): Seen {
  const key = `prende.machine.${stationId}.seen`;
  const read = (): string[] => {
    try {
      return JSON.parse(storage.getItem(key) ?? '[]') as string[];
    } catch {
      return [];
    }
  };
  return {
    has: (id) => read().includes(id),
    add: (id) => {
      storage.setItem(key, JSON.stringify([...read(), id].slice(-200)));
    },
  };
}

export type Decision =
  | { type: 'ack-only' }
  | { type: 'activate'; command: MachineCommand }
  | { type: 'extend'; activationId: string; endsAt: number | null };

/** Qué hacer con una orden que llega, dada la memoria de ids y el reloj local. */
export function decide(command: MachineCommand, seen: Seen, state: MachineState): Decision {
  if (seen.has(command.id)) return { type: 'ack-only' };
  if (command.action === 'extend') {
    const fromServer = command.endsAt ? Date.parse(command.endsAt) : null;
    const local =
      state.phase === 'timed' && state.activationId === command.activationId
        ? state.endsAt + command.grant.quantity * 60_000
        : null;
    return { type: 'extend', activationId: command.activationId, endsAt: fromServer ?? local };
  }
  return { type: 'activate', command };
}

/** Cuánto dura la animación de «trabajando» de cada tipo (la impresora real tarda lo suyo). */
export function workDurationMs(command: MachineCommand): number {
  switch (command.kind) {
    case 'print':
      return Math.min(6000, 1200 + command.grant.quantity * 300);
    case 'photo':
      return 1500 + command.grant.quantity * 400;
    case 'locker':
      return 1500;
    case 'time':
    case 'session':
      return 0;
  }
}
