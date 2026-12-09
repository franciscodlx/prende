import { expect, test } from '@playwright/test';
import { audit, buyInKiosk, enterAsOperator, freshPrinter, openMachine, payInSimulator } from './helpers';

// Iteración 11: la máquina se desconecta justo después del pago. Nadie se queda esperando a ciegas.

test('orden atorada: el recibo lo dice, el operador la cancela y la persona queda para reintentar o atender', async ({
  page,
  context,
  request,
}) => {
  test.setTimeout(90_000);
  const id = await freshPrinter(request, 'Atorada');
  const machine = await openMachine(context, id);
  await buyInKiosk(page, id, /1 hoja/);
  await machine.close(); // la máquina se cae entre el cobro y el pago
  await payInSimulator(page);
  const main = page.getByRole('main');
  await expect(main.getByText(/Avisando a la máquina/)).toBeVisible();
  // Pasado el umbral (10 s en pruebas), el recibo lo dice sin recargar.
  await expect(main.getByText(/La máquina no ha respondido\. Ya le avisamos al encargado/)).toBeVisible({
    timeout: 40_000,
  });
  const ref =
    /Referencia (\d+)/.exec((await page.getByText(/^Referencia \d+/).textContent()) ?? '')?.[1] ?? '';
  await audit(page);

  const operator = await context.newPage();
  await operator.goto('/operador');
  await enterAsOperator(operator);
  const item = operator.getByRole('listitem').filter({ hasText: `Referencia ${ref}` });
  await expect(item.getByText(/La máquina no ha confirmado la orden desde las/)).toBeVisible();
  await expect(operator).toHaveTitle(/^\(\d+\) Operador/);
  await audit(operator);
  await item.getByRole('button', { name: /Dar por fallida y cancelar la orden/ }).click();
  await expect(item.getByRole('button', { name: /Reintentar en la máquina/ })).toBeVisible();
  await expect(item.getByText(/Motivo: la máquina no confirmó la orden a tiempo/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Algo falló en la máquina' })).toBeVisible();
});
