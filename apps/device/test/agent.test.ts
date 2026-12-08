import { describe, expect, it, vi } from 'vitest';
import { type Command, DeviceAgent, type Machine, type ServerApi } from '../src/agent.js';
import { SseParser } from '../src/sse.js';

function setup(machineOverrides: Partial<Machine> = {}) {
  const calls: string[] = [];
  const seen = new Set<string>();
  let now = Date.parse('2026-12-07T18:00:00Z');
  const pending: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 0;
  const machine: Machine = {
    activate: vi.fn(async (c: Command) => {
      calls.push(`activate:${c.id}`);
    }),
    stop: vi.fn(async (id: string) => {
      calls.push(`stop:${id}`);
    }),
    ...machineOverrides,
  };
  const server: ServerApi = {
    ack: vi.fn(async (id: string, result: string) => {
      calls.push(`ack:${id}:${result}`);
    }),
    report: vi.fn(async (id: string, outcome: string) => {
      calls.push(`report:${id}:${outcome}`);
    }),
  };
  const agent = new DeviceAgent(
    machine,
    server,
    { has: (id) => seen.has(id), add: (id) => seen.add(id) },
    {
      now: () => now,
      setTimeout: (fn, ms) => {
        const id = nextId++;
        pending.push({ at: now + ms, fn, id });
        return id;
      },
      clearTimeout: (h) => {
        const i = pending.findIndex((p) => p.id === h);
        if (i >= 0) pending.splice(i, 1);
      },
    },
    () => undefined,
  );
  const advance = async (ms: number) => {
    now += ms;
    for (const p of pending.filter((x) => x.at <= now)) {
      pending.splice(pending.indexOf(p), 1);
      p.fn();
    }
    await new Promise((r) => setTimeout(r, 0));
  };
  return { agent, calls, advance };
}

const cmd = (over: Partial<Command> = {}): Command => ({
  id: 'c1',
  activationId: 'a1',
  action: 'activate',
  kind: 'print',
  label: '1 hoja',
  grant: { quantity: 1, unit: 'page' },
  endsAt: null,
  ...over,
});

describe('DeviceAgent', () => {
  it('enciende, confirma y reporta; una reentrega solo repite el ack', async () => {
    const { agent, calls } = setup();
    await agent.handle(cmd());
    await agent.handle(cmd());
    expect(calls).toEqual(['activate:c1', 'ack:c1:ok', 'report:a1:done', 'ack:c1:ok']);
  });

  it('si el hardware falla, lo confirma como fallo y no reintenta', async () => {
    const { agent, calls } = setup({
      activate: () => Promise.reject(new Error('sin papel')),
    });
    await agent.handle(cmd());
    await agent.handle(cmd());
    expect(calls).toEqual(['ack:c1:failed', 'ack:c1:ok']);
  });

  it('tiempo de uso: apaga sola al terminar y una recarga recorre el apagado', async () => {
    const { agent, calls, advance } = setup();
    await agent.handle(cmd({ kind: 'time', grant: { quantity: 2, unit: 'minute' }, label: '2 minutos' }));
    expect(calls).toEqual(['activate:c1', 'ack:c1:ok']);

    await advance(60_000);
    const newEnd = new Date(Date.parse('2026-12-07T18:00:00Z') + 5 * 60_000).toISOString();
    await agent.handle(cmd({ id: 'c2', action: 'extend', kind: 'time', endsAt: newEnd }));
    await advance(90_000); // pasa la hora original (2 min) y no apaga
    expect(calls).not.toContain('stop:a1');

    await advance(3 * 60_000);
    expect(calls.slice(-2)).toEqual(['stop:a1', 'report:a1:done']);
  });
});

describe('SseParser', () => {
  it('arma mensajes aunque lleguen partidos e ignora latidos', () => {
    const p = new SseParser();
    expect(p.push(': latido\n\nevent: command\nda')).toEqual([]);
    expect(p.push('ta: {"id":1}\n\nevent: hello\ndata: x\r\n\r\n')).toEqual([
      { event: 'command', data: '{"id":1}' },
      { event: 'hello', data: 'x' },
    ]);
  });
});

describe('DeviceAgent (recarga antes de encender)', () => {
  it('suma los minutos de una recarga sin hora de fin a la hora de apagado local', async () => {
    const { agent, calls, advance } = setup();
    await agent.handle(cmd({ kind: 'time', grant: { quantity: 1, unit: 'minute' }, label: '1 minuto' }));
    await agent.handle(
      cmd({ id: 'c2', action: 'extend', kind: 'time', grant: { quantity: 2, unit: 'minute' }, endsAt: null }),
    );
    await advance(2 * 60_000);
    expect(calls).not.toContain('stop:a1');
    await advance(60_000);
    expect(calls).toContain('stop:a1');
  });
});
