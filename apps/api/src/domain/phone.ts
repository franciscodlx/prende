import { DomainError } from './errors.js';

/** Celular de México a 10 dígitos, como lo exige CoDi. Acepta +52, espacios y guiones. */
export class MxPhone {
  private constructor(readonly digits: string) {}

  static parse(input: string): MxPhone {
    let digits = input.replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('52')) digits = digits.slice(2);
    if (digits.length === 13 && digits.startsWith('521')) digits = digits.slice(3);
    if (!/^\d{10}$/.test(digits)) {
      throw new DomainError('INVALID_PHONE', 'El celular debe tener 10 dígitos');
    }
    return new MxPhone(digits);
  }

  /** Para mostrar sin exponer el número completo: ••• ••• 5678. */
  masked(): string {
    return `••• ••• ${this.digits.slice(-4)}`;
  }
}
