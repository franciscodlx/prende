import { describe, expect, it } from 'vitest';
import type { MachineCommand, PurchaseView } from '../api';
import { clock, phoneDigits, purchaseSentence, spokenDuration } from './format';
import { decide, type Seen, workDurationMs } from './machine';
import { matchRoute } from './router';

describe('router', () => {
  it.each([
    ['/', { name: 'home' }],
    ['/operador', { name: 'operator' }],
    ['/k/imprime', { name: 'kiosk', stationId: 'imprime' }],
    ['/m/casillero-a/', { name: 'machine', stationId: 'casillero-a' }],
    [
      '/r/2f7c1f7e-1111-4a5b-9c9c-0123456789ab',
      { name: 'receipt', id: '2f7c1f7e-1111-4a5b-9c9c-0123456789ab' },
    ],
    ['/k/Mayus', { name: 'notFound' }],
    ['/nada', { name: 'notFound' }],
  ])('%s', (path, route) => {
    expect(matchRoute(path)).toEqual(route);
  });
});

describe('formato', () => {
  it('reloj y duración hablada', () => {
    expect(clock(125)).toBe('02:05');
    expect(clock(3725)).toBe('1:02:05');
    expect(spokenDuration(125)).toBe('2 minutos y 5 segundos');
    expect(spokenDuration(60)).toBe('1 minuto');
    expect(spokenDuration(0)).toBe('0 segundos');
  });

  it('normaliza celulares mexicanos', () => {
    expect(phoneDigits('+52 1 55 1234 5678')).toBe('5512345678');
    expect(phoneDigits('55-1234-5678')).toBe('5512345678');
  });

  const base: PurchaseView = {
    id: 'p',
    station: { id: 'cowork', name: 'Cowork', kind: 'session', place: '' },
    offerLabel: 'Pase',
    grantText: '5 entradas',
    amount: 4,
    amountText: '$4.00',
    channel: 'CODI_QR',
    numRef: '1',
    qrString: null,
    phoneMasked: null,
    status: 'PAID',
    expired: false,
    expiresAt: '',
    paidAt: null,
    extendsActivationId: null,
    activation: {
      id: 'a',
      stationId: 'cowork',
      kind: 'session',
      status: 'RUNNING',
      grantText: '5 entradas',
      accessCode: '042917',
      remaining: 5,
      startedAt: null,
      endsAt: null,
      remainingSeconds: null,
      finishedAt: null,
      detail: null,
      canExtend: false,
    },
  };

  it('dicta el código dígito por dígito para la voz', () => {
    expect(purchaseSentence(base)).toBe('Tu código de acceso es 0 4 2 9 1 7. Te quedan 5 entradas.');
  });

  it('explica un cobro vencido sin asustar', () => {
    expect(
      purchaseSentence({ ...base, status: 'AWAITING_PAYMENT', expired: true, activation: null }),
    ).toMatch(/No se te cobró nada/);
  });
});

describe('máquina virtual', () => {
  const seen = (ids: string[] = []): Seen => {
    const set = new Set(ids);
    return { has: (id) => set.has(id), add: (id) => set.add(id) };
  };
  const cmd = (over: Partial<MachineCommand> = {}): MachineCommand => ({
    id: 'c1',
    activationId: 'a1',
    action: 'activate',
    kind: 'time',
    label: '1 minuto',
    grant: { quantity: 1, unit: 'minute' },
    endsAt: null,
    ...over,
  });

  it('una orden ya cumplida solo se confirma', () => {
    expect(decide(cmd(), seen(['c1']), { phase: 'idle' })).toEqual({ type: 'ack-only' });
    expect(decide(cmd(), seen(), { phase: 'idle' }).type).toBe('activate');
  });

  it('una recarga sin hora del servidor suma a la hora local', () => {
    const state = { phase: 'timed' as const, activationId: 'a1', label: '', endsAt: 1_000_000 };
    const d = decide(
      cmd({ id: 'c2', action: 'extend', grant: { quantity: 2, unit: 'minute' } }),
      seen(),
      state,
    );
    expect(d).toEqual({ type: 'extend', activationId: 'a1', endsAt: 1_000_000 + 120_000 });
    const iso = '2026-12-07T18:30:00.000Z';
    expect(decide(cmd({ id: 'c3', action: 'extend', endsAt: iso }), seen(), state)).toMatchObject({
      endsAt: Date.parse(iso),
    });
  });

  it('el trabajo dura según el tipo', () => {
    expect(workDurationMs(cmd({ kind: 'print', grant: { quantity: 10, unit: 'page' } }))).toBe(4200);
    expect(workDurationMs(cmd())).toBe(0);
  });
});
