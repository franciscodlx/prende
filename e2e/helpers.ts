import { createHmac } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, type BrowserContext, expect, type Page } from '@playwright/test';
import { ADMIN_TOKEN, DEVICE_SECRET } from '../playwright.config';

/** Mismo cálculo que HmacDeviceAuth del servidor. */
export const deviceToken = (stationId: string) =>
  createHmac('sha256', DEVICE_SECRET).update(`prende-device:${stationId}`).digest('base64url');

/**
 * Lavadora propia de una prueba. Desde la iteración 7 una lavadora en marcha forma fila: si dos
 * pruebas compartieran `lavadora-3`, la segunda caería en la fila de la primera.
 */
export async function freshWasher(request: APIRequestContext, label: string): Promise<string> {
  const res = await request.post('/api/admin/stations', {
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    data: {
      name: `${label} ${Math.random().toString(36).slice(2, 8)}`.slice(0, 40),
      kind: 'time',
      place: 'Lavandería de pruebas',
      offers: [
        { label: '1 minuto (prueba)', price: 1, quantity: 1 },
        { label: '15 minutos', price: 2, quantity: 15 },
      ],
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

/** Impresora propia de una prueba: sus órdenes pendientes no le llegan a otras pruebas. */
export async function freshPrinter(request: APIRequestContext, label: string): Promise<string> {
  const res = await request.post('/api/admin/stations', {
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    data: {
      name: `${label} ${Math.random().toString(36).slice(2, 8)}`.slice(0, 40),
      kind: 'print',
      place: 'Pruebas',
      offers: [{ label: '1 hoja', price: 1, quantity: 1 }],
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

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

/** Nada se sale de lado (en celular, una tabla ancha estiraba toda la página). */
export async function noHorizontalOverflow(page: Page) {
  const offenders = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= vw) return [];
    // Los elementos más profundos que se salen (sus hijos ya no): ahí está la causa.
    return [...document.querySelectorAll('body *')]
      .filter((e) => e.getBoundingClientRect().right > vw + 1)
      .filter((e) => ![...e.children].some((c) => c.getBoundingClientRect().right > vw + 1))
      .slice(0, 5)
      .map(
        (e) =>
          `<${e.tagName.toLowerCase()} class="${e.className}"> ${(e.textContent ?? '').trim().slice(0, 50)}`,
      );
  });
  expect(offenders, 'la página se desborda horizontalmente').toEqual([]);
}

export async function audit(page: Page) {
  await noHorizontalOverflow(page);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}
