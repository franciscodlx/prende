import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import { Money } from '../../../src/domain/money.js';

describe('Money', () => {
  it('convierte pesos a centavos sin errores de flotante', () => {
    expect(Money.fromPesos(0.1 + 0.2).cents).toBe(30);
    expect(Money.fromPesos(150.1).cents).toBe(15010);
    expect(Money.fromPesos(1234.56).toPesos()).toBe(1234.56);
  });

  it('rechaza montos negativos, no enteros o no finitos', () => {
    expect(() => Money.ofCents(-1)).toThrow(DomainError);
    expect(() => Money.ofCents(1.5)).toThrow(DomainError);
    expect(() => Money.fromPesos(Number.NaN)).toThrow(DomainError);
  });

  it('calcula porcentajes con redondeo y restas que no bajan de cero', () => {
    expect(Money.fromPesos(1000).percent(30).toPesos()).toBe(300);
    expect(Money.ofCents(333).percent(50).cents).toBe(167);
    expect(Money.fromPesos(10).minusOrZero(Money.fromPesos(25)).isZero()).toBe(true);
  });

  it('formatea en pesos mexicanos', () => {
    expect(Money.fromPesos(1500).format()).toMatch(/\$\s?1,500\.00/);
  });
});
