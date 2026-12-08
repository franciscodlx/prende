import { expect, type Page, test } from '@playwright/test';
import { audit, buyInKiosk, deviceToken, enterAsOperator, payInSimulator } from './helpers';

/** La tabla de máquinas (la de ventas también nombra cada máquina). */
const machines = (page: Page) => page.getByRole('table', { name: 'Estado de cada máquina' });

// Iteración 5: el operador da de alta, ajusta y pausa máquinas, imprime su cartel y ve sus ventas.

test('dar de alta una máquina desde el operador y venderle de inmediato', async ({ page, context }, info) => {
  const name = `Cabina ${info.project.name}`;
  await page.goto('/operador');
  await enterAsOperator(page);
  await page.getByRole('link', { name: 'Agregar máquina' }).click();
  await expect(page.getByRole('heading', { name: 'Nueva máquina' })).toBeFocused();
  await audit(page);

  await page.getByRole('radio', { name: /Cabina de retratos/ }).check();
  // Al elegir el tipo se sugiere una opción con la unidad correcta.
  await expect(page.getByLabel('Nombre de la opción')).toHaveValue('Tira de 4 fotos');
  await expect(page.getByLabel('Cantidad de fotos')).toHaveValue('4');
  await page.getByLabel('Nombre', { exact: true }).fill(name);
  await page.getByLabel('Dónde está').fill('Explanada');
  await page.getByRole('button', { name: 'Agregar opción' }).click();
  await expect(page.getByLabel('Nombre de la opción').nth(1)).toBeFocused();
  await page.getByLabel('Nombre de la opción').nth(1).fill('Tira doble');
  await page.getByLabel('Precio en pesos').nth(1).fill('2.50');
  await page.getByLabel('Cantidad de fotos').nth(1).fill('8');
  await page.getByRole('button', { name: 'Dar de alta' }).click();

  await expect(page.getByRole('heading', { name: 'Operador' })).toBeVisible();
  const id = `cabina-${info.project.name}`;
  await expect(page.getByRole('rowheader', { name: new RegExp(name) })).toBeVisible();

  // Se conecta una máquina con el token de su id y ya vende la opción nueva.
  const machine = await context.newPage();
  await machine.goto(`/m/${id}#token=${deviceToken(id)}`);
  await expect(machine.getByRole('main').getByText('Conectada a Prende')).toBeVisible();
  const buyer = await context.newPage();
  await buyInKiosk(buyer, id, /Tira doble/);
  await expect(buyer.getByRole('main').getByText('$2.50').first()).toBeVisible();
});

test('editar precios y pausar: el kiosco deja de vender sin cobrar', async ({ page, context }) => {
  await page.goto('/operador');
  await enterAsOperator(page);
  await page.getByRole('link', { name: 'Editar Casillero A' }).click();
  await expect(page.getByRole('heading', { name: /Editar «Casillero A»/ })).toBeVisible();
  await expect(page.getByText(/No se puede cambiar/)).toBeVisible();
  await expect(page.getByRole('radio', { name: /Casillero/ })).toHaveCount(0);
  await page.getByLabel('Precio en pesos').first().fill('0.5');
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  // El navegador valida el mínimo antes de enviar; el servidor también (lo prueba la API).
  await expect(page.getByRole('heading', { name: /Editar/ })).toBeVisible();
  await page.getByLabel('Precio en pesos').first().fill('1');
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByRole('heading', { name: 'Operador' })).toBeVisible();

  await page.getByRole('button', { name: 'Pausar Casillero A' }).click();
  await expect(
    machines(page)
      .getByRole('row', { name: /Casillero A/ })
      .getByText('En pausa: no vende'),
  ).toBeVisible();
  const kiosk = await context.newPage();
  await kiosk.goto('/k/casillero-a');
  await expect(kiosk.getByRole('button', { name: 'Máquina en pausa' })).toBeDisabled();
  await expect(kiosk.getByText(/en pausa por mantenimiento/)).toBeVisible();
  await audit(kiosk);

  await page.getByRole('button', { name: 'Reanudar Casillero A' }).click();
  await expect(
    machines(page)
      .getByRole('row', { name: /Casillero A/ })
      .getByText('En pausa: no vende'),
  ).toBeHidden();
});

test('el cartel imprimible lleva el QR al kiosco, precios y pasos', async ({ page }) => {
  await page.goto('/cartel/lavadora-3');
  await expect(page.getByRole('heading', { name: 'Lavadora 3' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Código QR para comprar en Lavadora 3' })).toBeVisible();
  await expect(page.getByText(/localhost:7269\/k\/lavadora-3/)).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: '15 minutos' })).toContainText('$2.00');
  await audit(page);
  // Al imprimir solo queda el cartel.
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Imprimir cartel' })).toBeHidden();
  await expect(page.getByText(/Modo demostración/)).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Lavadora 3' })).toBeVisible();
});

test('ventas del día por máquina y descarga en CSV', async ({ page, context }) => {
  const kiosk = await context.newPage();
  await kiosk.goto('/m/imprime#token=' + deviceToken('imprime'));
  await expect(kiosk.getByRole('main').getByText('Conectada a Prende')).toBeVisible();
  const buyer = await context.newPage();
  await buyInKiosk(buyer, 'imprime', /1 hoja/);
  await payInSimulator(buyer);
  await expect(buyer.getByRole('heading', { name: '¡Listo!' })).toBeVisible({ timeout: 15_000 });

  await page.goto('/operador');
  await enterAsOperator(page);
  const sales = page.getByRole('region', { name: 'Ventas' });
  await expect(sales.getByRole('rowheader', { name: 'Imprime al pagar' })).toBeVisible();
  await expect(sales.getByText(/en \d+ ventas?/)).toBeVisible();
  const download = page.waitForEvent('download');
  await sales.getByRole('button', { name: 'Descargar CSV del día' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^prende-ventas-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = (await (await import('node:fs/promises')).readFile((await file.path()) ?? '', 'utf8')).replace(
    /^﻿/,
    '',
  );
  expect(text.split('\r\n')[0]).toBe(
    'Máquina,Id,Ventas,Ingresos (MXN),Fallas sin atender,Fallas atendidas,Pagos incompletos,Monto incompleto (MXN)',
  );
  expect(text).toMatch(/Imprime al pagar,imprime,\d+,/);
  await audit(page);
});
