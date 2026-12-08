import { describe, expect, it } from 'vitest';
import { Activation } from '../../../src/domain/activation.js';
import { DomainError } from '../../../src/domain/errors.js';

const t0 = new Date('2026-12-07T18:00:00Z');
const at = (seconds: number) => new Date(t0.getTime() + seconds * 1000);

function timed(minutes = 15) {
  return Activation.create({
    id: 'a1',
    purchaseId: 'p1',
    stationId: 'lavadora-3',
    kind: 'time',
    grant: { quantity: minutes, unit: 'minute' },
    now: t0,
  });
}

describe('Activation (push)', () => {
  it('nace en cola y anuncia ActivationQueued', () => {
    const { activation, events } = timed();
    expect(activation.status).toBe('QUEUED');
    expect(events.map((e) => e.type)).toEqual(['ActivationQueued']);
  });

  it('el tiempo empieza a correr cuando la máquina confirma, no cuando se paga', () => {
    const { activation } = timed(15);
    const events = activation.start(at(90));
    expect(activation.status).toBe('RUNNING');
    expect(activation.endsAt?.toISOString()).toBe(at(90 + 15 * 60).toISOString());
    expect(events).toMatchObject([{ type: 'ActivationStarted', endsAt: at(90 + 900).toISOString() }]);
    expect(activation.remainingSeconds(at(90 + 60))).toBe(840);
  });

  it('confirmar dos veces no cambia nada', () => {
    const { activation } = timed();
    activation.start(at(1));
    expect(activation.start(at(30))).toEqual([]);
    expect(activation.endsAt?.toISOString()).toBe(at(1 + 900).toISOString());
  });

  it('una recarga antes de encender suma al total; durante el uso recorre la hora de fin', () => {
    const { activation } = timed(15);
    activation.extend('p2', 15, at(10));
    expect(activation.grant.quantity).toBe(30);
    activation.start(at(20));
    expect(activation.endsAt?.toISOString()).toBe(at(20 + 1800).toISOString());

    const events = activation.extend('p3', 5, at(60));
    expect(events).toMatchObject([{ type: 'ActivationExtended', addedMinutes: 5 }]);
    expect(activation.endsAt?.toISOString()).toBe(at(20 + 1800 + 300).toISOString());
  });

  it('la misma recarga no se suma dos veces', () => {
    const { activation } = timed(15);
    activation.extend('p2', 15, t0);
    expect(activation.extend('p2', 15, t0)).toEqual([]);
    expect(activation.grant.quantity).toBe(30);
  });

  it('si el tiempo ya se agotó, la recarga cuenta desde ahora', () => {
    const { activation } = timed(1);
    activation.start(t0);
    activation.extend('p2', 2, at(600));
    expect(activation.endsAt?.toISOString()).toBe(at(600 + 120).toISOString());
  });

  it('una activación terminada no se extiende ni se reabre', () => {
    const { activation } = timed();
    activation.start(t0);
    expect(activation.finish('done', at(5))).toMatchObject([{ type: 'ActivationCompleted' }]);
    expect(activation.finish('failed', at(6))).toEqual([]);
    expect(activation.canExtend()).toBe(false);
    expect(() => activation.extend('p9', 5, at(7))).toThrow(DomainError);
    expect(activation.remainingSeconds(at(7))).toBeNull();
  });

  it('solo el tiempo de uso se extiende', () => {
    const { activation } = Activation.create({
      id: 'a2',
      purchaseId: 'p1',
      stationId: 'imprime',
      kind: 'print',
      grant: { quantity: 1, unit: 'page' },
      now: t0,
    });
    expect(activation.canExtend()).toBe(false);
    expect(activation.start(t0)).toMatchObject([{ type: 'ActivationStarted', endsAt: null }]);
    expect(activation.finish('failed', at(3), 'sin papel')).toMatchObject([
      { type: 'ActivationFailed', reason: 'sin papel' },
    ]);
    expect(activation.status).toBe('FAILED');
  });

  it('no permite canjear un pase en una máquina push', () => {
    const { activation } = timed();
    expect(() => activation.redeem(t0)).toThrow(DomainError);
  });
});

describe('Activation (pass)', () => {
  const pass = (entries = 2) =>
    Activation.create({
      id: 'a3',
      purchaseId: 'p1',
      stationId: 'cowork',
      kind: 'session',
      grant: { quantity: entries, unit: 'entry' },
      accessCode: '012345',
      now: t0,
    });

  it('emite el pase activo con su código', () => {
    const { activation, events } = pass();
    expect(activation.status).toBe('RUNNING');
    expect(activation.toSnapshot().accessCode).toBe('012345');
    expect(events).toMatchObject([{ type: 'PassIssued', remaining: 2 }]);
  });

  it('exige un código de 6 dígitos', () => {
    expect(() =>
      Activation.create({
        id: 'x',
        purchaseId: 'p',
        stationId: 'cowork',
        kind: 'session',
        grant: { quantity: 1, unit: 'entry' },
        now: t0,
      }),
    ).toThrow(DomainError);
  });

  it('cada entrada consume una; la última cierra el pase y ya no deja pasar', () => {
    const { activation } = pass(2);
    expect(activation.redeem(at(1))).toMatchObject([{ type: 'PassRedeemed', remaining: 1 }]);
    expect(activation.redeem(at(2)).map((e) => e.type)).toEqual(['PassRedeemed', 'ActivationCompleted']);
    expect(activation.status).toBe('DONE');
    expect(() => activation.redeem(at(3))).toThrow(DomainError);
  });

  it('un pase no se «enciende»', () => {
    expect(() => pass().activation.start(t0)).toThrow(DomainError);
  });
});
