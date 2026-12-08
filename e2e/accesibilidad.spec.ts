import { expect, test } from '@playwright/test';
import {
  audit,
  buyInKiosk,
  deviceToken,
  enterAsOperator,
  freshWasher,
  openMachine,
  payInSimulator,
} from './helpers';

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`modo ${scheme === 'light' ? 'claro' : 'oscuro'}`, () => {
    test.use({ colorScheme: scheme });

    test('inicio y kiosco sin violaciones WCAG 2.2 AA', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Máquinas', exact: true })).toBeVisible();
      await audit(page);
      await page.goto('/k/lavadora-3');
      await page.getByRole('radio', { name: 'Notificación a mi celular' }).check();
      await audit(page);
    });

    test('recibo (por pagar, encendido y pase) sin violaciones', async ({ page, context, request }) => {
      const washer = await freshWasher(request, 'A11y');
      await openMachine(context, washer);
      await buyInKiosk(page, washer, /1 minuto/);
      await audit(page);
      await payInSimulator(page);
      await expect(page.getByRole('heading', { name: '¡Se prendió!' })).toBeVisible();
      await audit(page);

      await buyInKiosk(page, 'cowork', /Pase de 1 entrada/);
      await payInSimulator(page);
      await expect(page.locator('.code')).toBeVisible();
      await audit(page);
    });

    test('máquina, entrada y operador sin violaciones', async ({ page, context }) => {
      const machine = await openMachine(context, 'imprime');
      await audit(machine);
      await page.goto(`/m/cowork#token=${deviceToken('cowork')}`);
      await expect(page.getByLabel('Código de acceso')).toBeVisible();
      await audit(page);
      await page.goto('/operador');
      await audit(page);
      await enterAsOperator(page);
      await expect(page.getByRole('heading', { name: 'Activaciones recientes' })).toBeVisible();
      await audit(page);
    });
  });
}

test('se compra solo con teclado', async ({ page, context }) => {
  await openMachine(context, 'imprime');
  await page.goto('/k/imprime');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Saltar al contenido' })).toBeFocused();
  await page.getByRole('radio', { name: /1 hoja/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: /10 hojas/ })).toBeChecked();
  await page.getByRole('button', { name: 'Pagar con CoDi' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Paga para encender' })).toBeFocused();
});
