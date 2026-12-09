import { expect, type Page, test } from '@playwright/test';
import { audit, enterAsOperator } from './helpers';

// Iteración 10: «Prueba las notificaciones del banco antes de la demo», guiada y con diagnóstico.

async function openWizard(page: Page) {
  await page.goto('/operador/prueba');
  await enterAsOperator(page);
  await expect(page.getByRole('heading', { name: '1. Antes de cobrar' })).toBeVisible();
  const main = page.getByRole('main');
  await expect(main.getByText(/Simulador: no se mueve dinero/)).toBeVisible();
  await expect(main.getByText(/\/webhooks\/pey/).first()).toBeVisible();
  return main;
}

test('prueba de $1: revisa, cobra, el aviso llega y lo dice con su latencia', async ({ page }) => {
  const main = await openWizard(page);
  await audit(page);
  await main.getByRole('radio', { name: /Cowork/ }).check();
  await main.getByRole('button', { name: 'Generar el cobro de prueba' }).click();
  await expect(main.getByText(/Esperando el aviso del banco/)).toBeVisible();
  await main.getByRole('button', { name: 'Simular pago del banco (demo)' }).click();
  await expect(main.getByText('Todo funciona')).toBeVisible({ timeout: 10_000 });
  await expect(main.getByText(/El aviso llegó ≈\d+\.\d s después del pago/)).toBeVisible();
  await expect(main.getByRole('link', { name: 'Ver los rayos X de este pago' })).toBeVisible();
  await audit(page);
});

test('prueba de $1: si Pey cobró pero el aviso no llega, dice que es el webhook y la URL', async ({
  page,
  request,
}) => {
  const main = await openWizard(page);
  await main.getByRole('radio', { name: /Cowork/ }).check();
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/purchases') && r.request().method() === 'POST',
  );
  await main.getByRole('button', { name: 'Generar el cobro de prueba' }).click();
  const { purchase } = (await (await created).json()) as { purchase: { id: string } };
  await expect(main.getByText(/Esperando el aviso del banco/)).toBeVisible();

  // El banco cobra, pero el webhook nunca llega (0 entregas).
  const sim = await request.post('/dev/pey/simulate', { data: { purchaseId: purchase.id, deliveries: 0 } });
  expect(sim.status()).toBe(200);
  await main.getByRole('button', { name: 'Ya pagué y no pasa nada' }).click();
  await expect(main.getByText('Pey recibió tu pago, pero su aviso no llegó')).toBeVisible({
    timeout: 10_000,
  });
  await expect(
    main.getByText(/la URL debe ser exactamente http:\/\/localhost:\d+\/webhooks\/pey/),
  ).toBeVisible();
  await audit(page);
});
