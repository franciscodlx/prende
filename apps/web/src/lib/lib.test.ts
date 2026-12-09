import { describe, expect, it } from 'vitest';
import type { MachineCommand, PurchaseView, TraceView } from '../api';
import {
  clock,
  formatTime,
  lineNotice,
  ordinal,
  phoneDigits,
  purchaseSentence,
  spokenDuration,
} from './format';
import { decide, type Seen, workDurationMs } from './machine';
import { matchRoute } from './router';
import { diagnose } from './test-charge';

describe('router', () => {
  it('rayos X por referencia o por id de compra', () => {
    expect(matchRoute('/operador/rayos-x/1234567')).toEqual({ name: 'xray', ref: '1234567' });
    expect(matchRoute('/operador/rayos-x/../x')).toEqual({ name: 'notFound' });
    expect(matchRoute('/operador/prueba')).toEqual({ name: 'testCharge' });
  });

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
    photoUrl: null,
    activation: {
      id: 'a',
      purchaseId: 'p',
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
      attempts: 1,
      resolution: null,
      line: null,
      stuck: false,
    },
  };

  it('dicta el código dígito por dígito para la voz', () => {
    expect(purchaseSentence(base)).toBe('Tu código de acceso es 0 4 2 9 1 7. Te quedan 5 entradas.');
  });

  it('en fila dice el lugar, la hora y que los minutos no se gastan esperando', () => {
    const waiting = purchaseSentence({
      ...base,
      station: { ...base.station, kind: 'time' },
      activation: {
        ...(base.activation as NonNullable<PurchaseView['activation']>),
        kind: 'time',
        status: 'WAITING',
        grantText: '30 minutos',
        line: { position: 2, startsAt: '2026-12-08T18:42:00' },
      },
    });
    expect(waiting).toMatch(/eres la segunda en la fila/);
    expect(waiting).toContain(`Te toca cerca de las ${formatTime('2026-12-08T18:42:00')} y tus`);
    expect(waiting).toMatch(/30 minutos empiezan a contar cuando se encienda\.$/);
    expect(ordinal(1)).toBe('la primera');
    expect(ordinal(7)).toBe('la número 7');
  });

  it('el kiosco avisa ANTES de pagar si la máquina está ocupada', () => {
    expect(lineNotice(null)).toBeNull();
    expect(lineNotice({ busy: false, freeAt: null, waiting: 0, full: false })).toBeNull();
    expect(lineNotice({ busy: true, freeAt: '2026-12-08T18:30:00', waiting: 0, full: false })).toBe(
      `Ocupada ahora. Si pagas ahora, eres la siguiente: te toca cerca de las ${formatTime('2026-12-08T18:30:00')} y tus minutos empiezan a contar cuando se encienda para ti.`,
    );
    expect(lineNotice({ busy: true, freeAt: '2026-12-08T18:30:00', waiting: 2, full: false })).toMatch(
      /quedas en el lugar 3/,
    );
    expect(lineNotice({ busy: true, freeAt: null, waiting: 5, full: true })).toMatch(/no se vende/);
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

describe('pase por QR', () => {
  it('ida y vuelta, solo para su estación', async () => {
    const { passQrValue, parsePassQr } = await import('./pass');
    const qr = passQrValue('cowork', '042917');
    expect(parsePassQr(qr, 'cowork')).toBe('042917');
    expect(parsePassQr(` ${qr}\n`, 'cowork')).toBe('042917');
    expect(parsePassQr(qr, 'otra-entrada')).toBeNull();
    expect(parsePassQr('042917', 'cowork')).toBeNull();
    expect(parsePassQr('PRENDE:cowork:04291', 'cowork')).toBeNull();
  });

  it('el mismo QR frente a la cámara no gasta más de una entrada por ventana', async () => {
    const { ScanGuard } = await import('./pass');
    let t = 0;
    const guard = new ScanGuard(8000, () => t);
    expect(guard.allow('111111')).toBe(true);
    t = 300;
    expect(guard.allow('111111')).toBe(false);
    expect(guard.allow('222222')).toBe(true);
    t = 9000;
    expect(guard.allow('111111')).toBe(true);
  });
});

describe('tira de la cabina', () => {
  it('una columna hasta 4 fotos, dos columnas para 8', async () => {
    const { stripLayout, FRAME } = await import('./strip');
    const four = stripLayout(4);
    expect(four.cells).toHaveLength(4);
    expect(new Set(four.cells.map((c) => c.x)).size).toBe(1);
    expect(four.width).toBe(FRAME.width + 48);
    const eight = stripLayout(8);
    expect(new Set(eight.cells.map((c) => c.x)).size).toBe(2);
    expect(eight.height).toBeLessThan(four.height * 1.01 + 1);
  });

  it('recorta al centro a 4:3 cámaras anchas y verticales', async () => {
    const { cropTo4x3 } = await import('./strip');
    expect(cropTo4x3(1920, 1080)).toEqual({ sx: 240, sy: 0, sw: 1440, sh: 1080 });
    expect(cropTo4x3(720, 1280)).toEqual({ sx: 0, sy: 370, sw: 720, sh: 540 });
    expect(cropTo4x3(640, 480)).toEqual({ sx: 0, sy: 0, sw: 640, sh: 480 });
  });
});

describe('operación', () => {
  it('rutas del operador y del cartel', () => {
    expect(matchRoute('/operador/maquinas/nueva')).toEqual({ name: 'stationEditor', stationId: null });
    expect(matchRoute('/operador/maquinas/imprime')).toEqual({ name: 'stationEditor', stationId: 'imprime' });
    expect(matchRoute('/cartel/cowork')).toEqual({ name: 'poster', stationId: 'cowork' });
    expect(matchRoute('/cartel/')).toEqual({ name: 'notFound' });
  });

  it('el CSV neutraliza fórmulas, escapa comillas y trae totales', async () => {
    const { csvCell, salesCsv } = await import('./csv');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-2+3')).toBe("'-2+3");
    expect(csvCell('Cabina, norte')).toBe('"Cabina, norte"');
    expect(csvCell(-3)).toBe('-3');
    const row = {
      stationId: 'imprime',
      name: 'Imprime',
      sales: 2,
      revenue: 9,
      revenueText: '$9.00',
      failed: 1,
      resolved: 2,
      underpaid: 0,
      underpaidAmount: 0,
    };
    const csv = salesCsv({ from: '', to: '', rows: [row], total: { ...row } });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.split('\r\n')).toEqual([
      `${String.fromCharCode(0xfeff)}Máquina,Id,Ventas,Ingresos (MXN),Fallas sin atender,Fallas atendidas,Pagos incompletos,Monto incompleto (MXN)`,
      'Imprime,imprime,2,9.00,1,2,0,0.00',
      'Total,,2,9.00,1,2,0,0.00',
      '',
    ]);
  });

  it('el día local va de medianoche a medianoche', async () => {
    const { dayRange, todayLocal } = await import('./day');
    const { from, to } = dayRange('2026-12-08');
    expect(Date.parse(to) - Date.parse(from)).toBe(86_400_000);
    expect(new Date(from).getHours()).toBe(0);
    expect(todayLocal(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});

describe('prueba de $1: diagnóstico', () => {
  const purchase = (over: Partial<PurchaseView> = {}): PurchaseView =>
    ({ status: 'PAID', channel: 'CODI_QR', ...over }) as PurchaseView;
  const trace = (titles: string[]) => ({ lines: titles.map((title) => ({ title })) }) as unknown as TraceView;
  const base = { since: '2026-12-08T18:00:00Z', webhookUrl: 'https://prende.test/webhooks/pey' };

  it('aviso por webhook: todo funciona', () => {
    expect(
      diagnose({ ...base, purchase: purchase(), trace: trace(['Llegó el aviso del banco']), rejected: [] })
        .tone,
    ).toBe('ok');
  });

  it('pagado solo por conciliación: el webhook no llegó (y dice la URL exacta)', () => {
    const d = diagnose({
      ...base,
      purchase: purchase(),
      trace: trace(['Conciliación: Prende preguntó a Pey']),
      rejected: [],
    });
    expect(d.title).toBe('Pey recibió tu pago, pero su aviso no llegó');
    expect(d.detail).toContain('https://prende.test/webhooks/pey');
  });

  it('conciliación + firmas rechazadas desde el cobro: el secreto no coincide (o el reloj)', () => {
    const t = trace(['Conciliación: Prende preguntó a Pey']);
    const secret = diagnose({
      ...base,
      purchase: purchase(),
      trace: t,
      rejected: [{ at: '2026-12-08T18:01:00Z', reason: 'ninguna firma coincide' }],
    });
    expect(secret.detail).toMatch(/PEY_WEBHOOK_SECRET no coincide/);
    const clockSkew = diagnose({
      ...base,
      purchase: purchase(),
      trace: t,
      rejected: [{ at: '2026-12-08T18:01:00Z', reason: 'mensaje fuera de la ventana de tiempo' }],
    });
    expect(clockSkew.detail).toMatch(/reloj/);
    // Un rechazo de ANTES del cobro no es de esta prueba.
    const old = diagnose({
      ...base,
      purchase: purchase(),
      trace: t,
      rejected: [{ at: '2026-12-08T17:00:00Z', reason: 'ninguna firma coincide' }],
    });
    expect(old.title).toBe('Pey recibió tu pago, pero su aviso no llegó');
  });

  it('sin pago todavía: pide revisar la app, según el canal', () => {
    const d = diagnose({
      ...base,
      purchase: purchase({ status: 'AWAITING_PAYMENT', channel: 'CODI_PUSH' }),
      trace: trace([]),
      rejected: [],
    });
    expect(d.tone).toBe('wait');
    expect(d.detail).toMatch(/aceptado la solicitud/);
  });
});
