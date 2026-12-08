import { expect, test } from '@playwright/test';
import { audit, buyInKiosk, enterAsOperator, openMachine } from './helpers';

// Iteración 9: rayos X de un pago. El banco avisa tres veces; Prende cumple una y lo muestra.

test('rayos X: tres avisos del banco, una sola impresión, y qué barrera detuvo cada repetición', async ({
  page,
  context,
  request,
}) => {
  await openMachine(context, 'imprime');
  await buyInKiosk(page, 'imprime', /1 hoja/);
  const purchaseId = page.url().split('/r/')[1] ?? '';
  // El banco reintenta el mismo aviso (mismo webhook-id) tres veces.
  const sim = await request.post('/dev/pey/simulate', { data: { purchaseId, deliveries: 3 } });
  expect(sim.status()).toBe(200);
  await expect(page.getByRole('heading', { name: '¡Listo!' })).toBeVisible({ timeout: 10_000 });
  const ref =
    /Referencia (\d+)/.exec((await page.getByText(/^Referencia \d+/).textContent()) ?? '')?.[1] ?? '';

  // El operador busca la referencia que trae la persona.
  await page.goto('/operador');
  await enterAsOperator(page);
  await page.getByLabel('Referencia del recibo').fill(ref);
  await page.getByRole('button', { name: 'Ver rayos X' }).click();
  await expect(page.getByRole('heading', { name: `Rayos X · Referencia ${ref}` })).toBeFocused();

  const main = page.getByRole('main');
  const summary = main.getByRole('list', { name: 'Resumen' });
  await expect(summary).toContainText('3 avisos del banco');
  await expect(summary).toContainText('2 repeticiones detenidas');
  await expect(summary).toContainText('1 orden a la máquina');
  await expect(summary).toContainText('1 encendido');
  await expect(main.getByText('Aviso repetido descartado')).toHaveCount(2);
  await expect(main.getByText('Barrera: Bandeja de entrada')).toHaveCount(2);
  await expect(main.getByText('Pey confirmó el cargo')).toBeVisible();
  await expect(main.getByText('¡Listo!', { exact: true })).toBeVisible();
  await audit(page);
});
