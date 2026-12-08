import { DomainError } from './errors.js';

const formatter = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

/**
 * Pesos mexicanos como entero de centavos: nada de flotantes en la lógica.
 * Pey habla en pesos con decimales; la conversión ocurre solo en los bordes.
 */
export class Money {
  private constructor(readonly cents: number) {}

  static readonly ZERO = new Money(0);

  static ofCents(cents: number): Money {
    if (!Number.isSafeInteger(cents) || cents < 0) {
      throw new DomainError('INVALID_AMOUNT', `Monto inválido: ${cents} centavos`);
    }
    return new Money(cents);
  }

  static fromPesos(pesos: number): Money {
    if (!Number.isFinite(pesos)) throw new DomainError('INVALID_AMOUNT', 'El monto no es un número');
    return Money.ofCents(Math.round(pesos * 100));
  }

  toPesos(): number {
    return this.cents / 100;
  }

  add(other: Money): Money {
    return new Money(this.cents + other.cents);
  }

  /** Resta que nunca baja de cero (saldo pendiente, monto por cobrar). */
  minusOrZero(other: Money): Money {
    return new Money(Math.max(0, this.cents - other.cents));
  }

  multiply(factor: number): Money {
    return Money.ofCents(Math.round(this.cents * factor));
  }

  percent(pct: number): Money {
    return Money.ofCents(Math.round((this.cents * pct) / 100));
  }

  isZero(): boolean {
    return this.cents === 0;
  }

  gte(other: Money): boolean {
    return this.cents >= other.cents;
  }

  equals(other: Money): boolean {
    return this.cents === other.cents;
  }

  format(): string {
    return formatter.format(this.toPesos());
  }
}
