import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import { Money } from '../../../src/domain/money.js';
import { Purchase } from '../../../src/domain/purchase.js';
import {
  deliveryModeOf,
  describeGrant,
  findOffer,
  isExtendable,
  type Station,
  validateStation,
} from '../../../src/domain/station.js';

const now = new Date('2026-12-07T18:00:00Z');

function open(price = 2) {
  return Purchase.open({
    id: 'p1',
    stationId: 'retratos',
    stationKind: 'photo',
    offerId: 'tira-4',
    offerLabel: 'Tira de 4 fotos',
    grant: { quantity: 4, unit: 'shot' },
    price: Money.fromPesos(price),
    channel: 'CODI_QR',
    numRef: '1234567',
    providerRef: { codiQrId: 'qr1' },
    qrString: '{}',
    phoneMasked: null,
    extendsActivationId: null,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 600_000),
  });
}

describe('Purchase', () => {
  it('un pago completo la cierra y anuncia PaymentConfirmed', () => {
    const p = open(2);
    const events = p.applyPayment({ transactionId: 'T1', amount: Money.fromPesos(2), paidAt: now });
    expect(p.status).toBe('PAID');
    expect(events).toMatchObject([{ type: 'PaymentConfirmed', amount: 200, purchaseId: 'p1' }]);
  });

  it('un pago menor no enciende nada', () => {
    const p = open(2);
    const events = p.applyPayment({ transactionId: 'T1', amount: Money.fromPesos(1.5), paidAt: now });
    expect(p.status).toBe('UNDERPAID');
    expect(events).toMatchObject([{ type: 'PaymentShort', amount: 150, expected: 200 }]);
  });

  it('un segundo cargo distinto sobre una compra cerrada se reporta, no se cumple', () => {
    const p = open();
    p.applyPayment({ transactionId: 'T1', amount: Money.fromPesos(2), paidAt: now });
    const events = p.applyPayment({ transactionId: 'T2', amount: Money.fromPesos(2), paidAt: now });
    expect(events).toMatchObject([{ type: 'ExtraPaymentReceived', transactionId: 'T2' }]);
    expect(p.toSnapshot().settledBy).toBe('T1');
  });

  it('vence solo si sigue esperando pago', () => {
    const p = open();
    const later = new Date(now.getTime() + 601_000);
    expect(p.isExpired(later)).toBe(true);
    p.applyPayment({ transactionId: 'T1', amount: Money.fromPesos(2), paidAt: later });
    expect(p.isExpired(later)).toBe(false);
  });

  it('sobrevive a la persistencia (snapshot)', () => {
    const p = open();
    const copy = Purchase.fromSnapshot(p.toSnapshot());
    expect(copy.toSnapshot()).toEqual(p.toSnapshot());
    expect(copy.price.cents).toBe(200);
  });
});

const station = (overrides: Partial<Station> = {}): Station => ({
  id: 'lavadora-3',
  name: 'Lavadora 3',
  kind: 'time',
  place: 'Lavandería',
  offers: [
    { id: 'min-15', label: '15 min', price: Money.fromPesos(2), grant: { quantity: 15, unit: 'minute' } },
  ],
  ...overrides,
});

describe('Station', () => {
  it('acepta una estación bien formada', () => {
    expect(validateStation(station()).id).toBe('lavadora-3');
    expect(findOffer(station(), 'min-15').grant.quantity).toBe(15);
  });

  it.each([
    ['id inválido', { id: 'Lavadora 3' }],
    ['sin ofertas', { offers: [] }],
    [
      'unidad que no corresponde al tipo',
      {
        offers: [
          { id: 'x', label: 'x', price: Money.fromPesos(1), grant: { quantity: 1, unit: 'page' as const } },
        ],
      },
    ],
    [
      'oferta gratis',
      {
        offers: [{ id: 'x', label: 'x', price: Money.ZERO, grant: { quantity: 1, unit: 'minute' as const } }],
      },
    ],
    [
      'oferta vacía',
      {
        offers: [
          { id: 'x', label: 'x', price: Money.fromPesos(1), grant: { quantity: 0, unit: 'minute' as const } },
        ],
      },
    ],
  ])('rechaza: %s', (_name, overrides) => {
    expect(() => validateStation(station(overrides))).toThrow(DomainError);
  });

  it('rechaza ofertas repetidas y ofertas desconocidas', () => {
    const offer = station().offers[0]!;
    expect(() => validateStation(station({ offers: [offer, offer] }))).toThrow(/repetida/);
    expect(() => findOffer(station(), 'nope')).toThrow(DomainError);
  });

  it('solo el acceso por sesión entrega un pase; solo el tiempo se extiende', () => {
    expect(deliveryModeOf('session')).toBe('pass');
    expect(deliveryModeOf('locker')).toBe('push');
    expect(isExtendable('time')).toBe(true);
    expect(isExtendable('print')).toBe(false);
  });

  it('describe lo comprado en palabras, con singular y plural', () => {
    expect(describeGrant({ quantity: 1, unit: 'minute' })).toBe('1 minuto');
    expect(describeGrant({ quantity: 4, unit: 'shot' })).toBe('4 fotos');
    expect(describeGrant({ quantity: 5, unit: 'entry' })).toBe('5 entradas');
  });
});
