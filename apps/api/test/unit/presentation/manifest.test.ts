import { describe, expect, it } from 'vitest';
import { buildManifest } from '../../../src/presentation/http/manifest.js';

const names = (id: string) => (id === 'retratos' ? 'Cabina de retratos' : null);

describe('manifiesto instalable', () => {
  it('el ícono de una máquina abre esa máquina, en pantalla completa', () => {
    const m = buildManifest('/m/retratos', names);
    expect(m).toMatchObject({
      start_url: '/m/retratos',
      id: '/m/retratos',
      display: 'fullscreen',
      short_name: 'Cabina de retratos',
      name: 'Prende · Cabina de retratos (máquina)',
    });
    expect(m.icons.some((i) => i.purpose === 'maskable')).toBe(true);
  });

  it('un kiosco se instala como app normal', () => {
    expect(buildManifest('/k/retratos', names)).toMatchObject({
      display: 'standalone',
      start_url: '/k/retratos',
    });
  });

  it.each([['https://evil.test'], ['//evil.test'], ['/m/../x'], ['/api/admin'], [['/m/a']], [undefined]])(
    'rutas ajenas o raras caen a la raíz: %s',
    (start) => {
      expect(buildManifest(start, names)).toMatchObject({ start_url: '/', name: 'Prende' });
    },
  );
});
