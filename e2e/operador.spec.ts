import { expect, type Page, test } from '@playwright/test';
import { audit, buyInKiosk, enterAsOperator, openMachine, payInSimulator } from './helpers';

/** La tabla de máquinas (la de ventas también nombra cada máquina). */
const machines = (page: Page) => page.getByRole('table', { name: 'Estado de cada máquina' });

test('el operador ve máquinas, activaciones en vivo y las notificaciones del banco', async ({
  page,
  context,
}) => {
  await page.goto('/operador');
  await enterAsOperator(page);
  await expect(page.getByRole('heading', { name: 'Operador' })).toBeVisible();
  await expect(machines(page).getByRole('row', { name: /Imprime al pagar/ })).toBeVisible();

  const machine = await openMachine(context, 'imprime');
  await expect(machines(page).getByRole('row', { name: /Imprime al pagar/ })).toContainText('Conectada', {
    timeout: 10_000,
  });

  const kiosk = await context.newPage();
  await buyInKiosk(kiosk, 'imprime', /1 hoja/);
  await payInSimulator(kiosk);
  await expect(page.getByRole('list').filter({ hasText: 'Imprime al pagar · 1 hoja' }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: '✓ aplicado' }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Conciliar ahora' }).click();
  await expect(page.getByRole('main').getByText(/Última conciliación/)).toBeVisible();
  await machine.close();
});

test('el operador abre la pantalla de una máquina ya autenticada', async ({ page, context }) => {
  await page.goto('/operador');
  await enterAsOperator(page);
  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Pantalla de la máquina Casillero A' }).click();
  const machine = await popup;
  await expect(machine.getByRole('main').getByText('Conectada a Prende')).toBeVisible();
  expect(machine.url()).not.toContain('token');
});

test('un token equivocado devuelve a la entrada con el motivo', async ({ page }) => {
  await page.goto('/operador');
  await page.getByLabel('Token del operador').fill('token-equivocado-123');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('alert')).toContainText('no coincide');
});

test('conectar un celular: el operador muestra el QR con el enlace de la máquina', async ({ page }) => {
  await page.goto('/operador');
  await enterAsOperator(page);
  await page.getByRole('button', { name: 'Conectar un celular como Cabina de retratos' }).click();
  const dialog = page.getByRole('dialog', { name: /Conectar un celular como «Cabina de retratos»/ });
  await expect(dialog.getByRole('img', { name: /Código QR para conectar/ })).toBeVisible();
  await expect(dialog.getByText(/no lo proyectes/)).toBeVisible();
  await audit(page);
  await dialog.getByRole('button', { name: 'Listo, cerrar' }).click();
  await expect(dialog).toBeHidden();
});
