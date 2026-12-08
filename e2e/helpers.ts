import { createHmac } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { type BrowserContext, expect, type Page } from '@playwright/test';
import { ADMIN_TOKEN, DEVICE_SECRET } from '../playwright.config';

/** Mismo cálculo que HmacDeviceAuth del servidor. */
export const deviceToken = (stationId: string) =>
  createHmac('sha256', DEVICE_SECRET).update(`prende-device:${stationId}`).digest('base64url');

/** Abre la pantalla de la máquina en otra pestaña y espera a que se conecte. */
export async function openMachine(context: BrowserContext, stationId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`/m/${stationId}#token=${deviceToken(stationId)}`);
  await expect(page.getByRole('main').getByText('Conectada a Prende')).toBeVisible();
  return page;
}

/** Compra la oferta elegida en el kiosco y deja el recibo abierto (QR por defecto). */
export async function buyInKiosk(page: Page, stationId: string, offer: string | RegExp) {
  await page.goto(`/k/${stationId}`);
  await page.getByRole('radio', { name: offer }).check();
  await page.getByRole('button', { name: 'Pagar con CoDi' }).click();
  await expect(page.getByRole('heading', { name: 'Paga para encender' })).toBeVisible();
}

export const payInSimulator = (page: Page) =>
  page.getByRole('button', { name: 'Simular pago del banco (demo)' }).click();

export async function enterAsOperator(page: Page) {
  await page.getByLabel('Token del operador').fill(ADMIN_TOKEN);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

export async function audit(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}
