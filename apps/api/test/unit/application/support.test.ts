import { describe, expect, it } from 'vitest';
import { buildConcept, CONCEPT_MAX } from '../../../src/application/use-cases/create-purchase.js';
import { DEMO_CATALOG, StaticCatalog } from '../../../src/infrastructure/catalog/catalog.js';
import { cryptoIds, HmacDeviceAuth, InMemoryPresence } from '../../../src/infrastructure/system/system.js';

describe('buildConcept', () => {
  it('cabe en los 40 caracteres de CoDi y conserva la referencia', () => {
    expect(buildConcept('Lavadora 3', '15 minutos', '1234567')).toBe('Lavadora 3 15 minutos #1234567');
    const long = buildConcept('Cabina de retratos de la plaza central', '8 fotos', '1234567');
    expect(long.length).toBeLessThanOrEqual(CONCEPT_MAX);
    expect(long.endsWith('8 fotos #1234567')).toBe(true);
    expect(long).toContain('…');
  });
});

describe('HmacDeviceAuth', () => {
  const auth = new HmacDeviceAuth('secreto-de-maquinas-123');

  it('el token de una estación no sirve para otra', () => {
    const token = auth.tokenFor('imprime');
    expect(auth.verify('imprime', token)).toBe(true);
    expect(auth.verify('casillero-a', token)).toBe(false);
    expect(auth.verify('imprime', token.slice(1))).toBe(false);
  });

  it('cambiar el secreto invalida los tokens', () => {
    expect(new HmacDeviceAuth('otro-secreto-de-maquinas').verify('imprime', auth.tokenFor('imprime'))).toBe(
      false,
    );
  });

  it('exige un secreto razonable', () => {
    expect(() => new HmacDeviceAuth('corto')).toThrow();
  });
});

describe('InMemoryPresence', () => {
  it('sigue en línea mientras quede alguna conexión; desconectar dos veces no descuenta de más', () => {
    const presence = new InMemoryPresence();
    const a = presence.connect('imprime');
    const b = presence.connect('imprime');
    a();
    a();
    expect(presence.isOnline('imprime')).toBe(true);
    b();
    expect(presence.isOnline('imprime')).toBe(false);
  });
});

describe('Catálogo', () => {
  it('el de la demo trae las cinco máquinas del reto', () => {
    const kinds = new StaticCatalog(DEMO_CATALOG).list().map((s) => s.kind);
    expect(kinds.sort()).toEqual(['locker', 'photo', 'print', 'session', 'time']);
  });

  it('rechaza ids repetidos', () => {
    expect(() => new StaticCatalog([DEMO_CATALOG[0]!, DEMO_CATALOG[0]!])).toThrow(/mismo id/);
  });

  it('genera códigos de acceso de 6 dígitos', () => {
    for (let i = 0; i < 50; i++) expect(cryptoIds.accessCode()).toMatch(/^\d{6}$/);
  });
});
