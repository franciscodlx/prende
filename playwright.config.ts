import { defineConfig, devices } from '@playwright/test';

const PORT = 7269;
export const ADMIN_TOKEN = 'e2e-token-prende-123456';
export const DEVICE_SECRET = 'e2e-device-secret-prende';

/**
 * E2E contra la app real (API + web compilada) en modo simulador con base en memoria.
 * El simulador firma los webhooks igual que Pey: se prueba la ruta de producción completa.
 * Un solo worker: las máquinas son compartidas (dos pantallas de la misma estación recibirían
 * las mismas órdenes, igual que en la vida real).
 */
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'es-MX',
    timezoneId: 'America/Mexico_City',
    trace: 'retain-on-failure',
    // Cámara falsa de Chromium (patrón de prueba animado) con permiso concedido: la cabina de
    // retratos y el lector de QR se prueban de verdad, sin hardware.
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
    permissions: ['camera'],
  },
  projects: [
    { name: 'escritorio', use: { ...devices['Desktop Chrome'], permissions: ['camera'] } },
    { name: 'celular', use: { ...devices['Pixel 7'], permissions: ['camera'] } },
  ],
  webServer: {
    command: 'pnpm --filter @prende/web build && pnpm --filter @prende/api exec tsx src/main/server.ts',
    url: `http://localhost:${PORT}/healthz`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PEY_MODE: 'simulator',
      DATABASE_PATH: ':memory:',
      PORT: String(PORT),
      PUBLIC_BASE_URL: `http://localhost:${PORT}`,
      ADMIN_TOKEN,
      DEVICE_SECRET,
      WEB_DIST: '../web/dist',
      LOG_LEVEL: 'warn',
      MAX_PURCHASES_PER_MINUTE: '200',
      // Todas las pruebas compran desde localhost y con el mismo celular: topes holgados (los prueba la API).
      MAX_PURCHASES_PER_CLIENT_PER_MINUTE: '500',
      MAX_PUSH_PER_PHONE: '500',
      // Órdenes atoradas (ADR 0016): el mínimo, para no esperar un minuto en la prueba.
      STUCK_AFTER_SECONDS: '10',
      // Las pruebas disparan la conciliación a mano (botón «Conciliar ahora»).
      RECONCILE_INTERVAL_SECONDS: '0',
    },
  },
});
