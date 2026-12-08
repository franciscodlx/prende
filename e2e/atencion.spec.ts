import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { audit, buyInKiosk, enterAsOperator, openMachine, payInSimulator } from './helpers';

// Iteración 6: quien pagó y la máquina no cumplió no se queda en el olvido.

/** Compra que la impresora rechaza («Simular una falla»); devuelve el recibo y su referencia. */
async function failedPurchase(
  context: BrowserContext,
): Promise<{ receipt: Page; printer: Page; ref: string }> {
  const printer = await openMachine(context, 'imprime');
  await printer.getByLabel(/Simular una falla/).check();
  const receipt = await context.newPage();
  await buyInKiosk(receipt, 'imprime', /1 hoja/);
  await payInSimulator(receipt);
  await expect(receipt.getByRole('heading', { name: 'Algo falló en la máquina' })).toBeVisible();
  const ref = /Referencia (\d+)/.exec(await receipt.getByText(/^Referencia \d+/).innerText())?.[1] ?? '';
  expect(ref).toMatch(/^\d{7}$/);
  return { receipt, printer, ref };
}

const pending = (page: Page, ref: string) =>
  page
    .getByRole('region', { name: /Requieren atención/ })
    .getByRole('listitem')
    .filter({ hasText: `Referencia ${ref}` });

test('reintentar en la máquina: sin cobrar otra vez, la persona recibe lo suyo', async ({
  page,
  context,
}) => {
  const { receipt, ref } = await failedPurchase(context);
  await page.goto('/operador');
  await enterAsOperator(page);
  const item = pending(page, ref);
  await expect(item).toContainText('Motivo: falla simulada en la demo');
  await expect(item).toContainText('pagó $1.00');
  await audit(page);

  await item.getByRole('button', { name: /Reintentar en la máquina/ }).click();
  // La falla simulada era solo para la orden anterior: esta vez imprime.
  await expect(receipt.getByRole('heading', { name: '¡Listo!' })).toBeVisible({ timeout: 15_000 });
  await expect(pending(page, ref)).toHaveCount(0);
});

test('marcar como atendida: la nota llega al recibo de la persona', async ({ page, context }) => {
  const { receipt, ref } = await failedPurchase(context);
  await page.goto('/operador');
  await enterAsOperator(page);
  const item = pending(page, ref);
  await item.getByRole('button', { name: /Marcar como atendida/ }).click();
  await expect(item.getByLabel('Qué se hizo')).toBeFocused();
  await item.getByRole('button', { name: 'Devolví el dinero en efectivo' }).click();
  await expect(item.getByLabel('Qué se hizo')).toHaveValue('Devolví el dinero en efectivo');
  await audit(page);
  await item.getByRole('button', { name: 'Guardar nota' }).click();
  await expect(pending(page, ref)).toHaveCount(0);

  await expect(receipt.getByRole('heading', { name: 'Te atendimos' })).toBeVisible();
  await expect(
    receipt.getByRole('main').getByText(/ya lo atendió: Devolví el dinero en efectivo/),
  ).toBeVisible();
  await audit(receipt);
});
