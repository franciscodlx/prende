import { describe, expect, it } from 'vitest';
import { DEV_ADMIN_TOKEN, loadConfig } from '../../../src/main/config.js';

const strong = { ADMIN_TOKEN: 'a'.repeat(24), DEVICE_SECRET: 'd'.repeat(24) };

describe('configuración', () => {
  it('en simulador local usa los secretos de desarrollo', () => {
    const c = loadConfig({ PEY_MODE: 'simulator' });
    expect(c.adminToken).toBe(DEV_ADMIN_TOKEN);
    expect(c.usingDevAdminToken).toBe(true);
  });

  it('publicada (NODE_ENV=production) exige tokens propios aunque sea simulador', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', PEY_MODE: 'simulator' })).toThrow(/ADMIN_TOKEN/);
    expect(() => loadConfig({ NODE_ENV: 'production', ADMIN_TOKEN: 'corto', DEVICE_SECRET: 'x' })).toThrow(
      /DEVICE_SECRET/,
    );
    const c = loadConfig({ NODE_ENV: 'production', ...strong });
    expect(c.usingDevAdminToken).toBe(false);
  });

  it('en live exige API key y secreto whsec_', () => {
    expect(() => loadConfig({ PEY_MODE: 'live', ...strong })).toThrow(/PEY_API_KEY/);
    expect(() =>
      loadConfig({ PEY_MODE: 'live', PEY_API_KEY: 'k', PEY_WEBHOOK_SECRET: 'nope', ...strong }),
    ).toThrow(/whsec_/);
    const c = loadConfig({ PEY_MODE: 'live', PEY_API_KEY: 'k', PEY_WEBHOOK_SECRET: 'whsec_abc', ...strong });
    expect(c.peyMode).toBe('live');
  });

  it('las variables vacías del .env cuentan como ausentes', () => {
    expect(loadConfig({ ADMIN_TOKEN: '', STATIONS_FILE: '' }).usingDevAdminToken).toBe(true);
  });
});
