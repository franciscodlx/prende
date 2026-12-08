import { describe, expect, it } from 'vitest';
import { slugify } from '../../../src/domain/station.js';

describe('slugify', () => {
  it.each([
    ['Cabina Plaza Norte', 'cabina-plaza-norte'],
    ['  Lavandería «La Güera» #3 ', 'lavanderia-la-guera-3'],
    ['Ñ', 'maquina'],
    ['¡¡!!', 'maquina'],
    ['a'.repeat(60), 'a'.repeat(36)],
    ['máquina de café ' + 'x'.repeat(30), 'maquina-de-cafe-xxxxxxxxxxxxxxxxxxxx'],
  ])('%s → %s', (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });
});
