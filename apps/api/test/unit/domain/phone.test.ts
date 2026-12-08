import { describe, expect, it } from 'vitest';
import { MxPhone } from '../../../src/domain/phone.js';

describe('MxPhone', () => {
  it.each([
    ['55 1234 5678', '5512345678'],
    ['+52 55 1234 5678', '5512345678'],
    ['+521 55-1234-5678', '5512345678'],
    ['(55) 1234-5678', '5512345678'],
  ])('normaliza %s', (input, digits) => {
    expect(MxPhone.parse(input).digits).toBe(digits);
  });

  it.each(['12345', '55123456789', 'abc'])('rechaza %s', (input) => {
    expect(() => MxPhone.parse(input)).toThrow(/10 dígitos/);
  });

  it('enmascara para mostrar', () => {
    expect(MxPhone.parse('5512345678').masked()).toBe('••• ••• 5678');
  });
});
