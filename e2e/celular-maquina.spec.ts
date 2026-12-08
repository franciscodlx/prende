import { expect, test } from '@playwright/test';
import { audit, buyInKiosk, deviceToken, openMachine, payInSimulator } from './helpers';

// Iteración 4: el celular ES la máquina. Chromium corre con una cámara falsa (patrón animado).

test('cabina de retratos: paga, la cámara dispara 4 fotos y la tira llega al recibo', async ({
  page,
  context,
}) => {
  const booth = await openMachine(context, 'retratos');
  await buyInKiosk(page, 'retratos', /Tira de 4 fotos/);
  await payInSimulator(page);

  // La cabina cuenta y dispara (≈ 4 × 2.7 s).
  await expect(booth.getByText('Foto 1 de 4')).toBeVisible();
  await expect(booth.getByRole('img', { name: 'La tira de fotos que se acaba de tomar' })).toBeVisible({
    timeout: 30_000,
  });

  await expect(page.getByRole('heading', { name: '¡Listo!' })).toBeVisible();
  const strip = page.getByRole('img', { name: /Tira de 4 fotos tomada en Cabina de retratos/ });
  await expect(strip).toBeVisible();
  // La imagen carga de verdad (no un ícono roto) y es una tira vertical.
  const size = await strip.evaluate((img: HTMLImageElement) => ({
    w: img.naturalWidth,
    h: img.naturalHeight,
  }));
  expect(size.w).toBe(688);
  expect(size.h).toBeGreaterThan(size.w * 2);
  await expect(page.getByRole('link', { name: 'Descargar mis fotos' })).toHaveAttribute(
    'download',
    'prende-retratos.jpg',
  );
  await audit(page);
});

test('el recibo del pase muestra su QR y el recibo se puede llevar en otro celular', async ({ page }) => {
  await buyInKiosk(page, 'cowork', /Pase de 1 entrada/);
  await payInSimulator(page);
  await expect(
    page.getByRole('img', { name: /Código QR de tu pase para la entrada de Cowork/ }),
  ).toBeVisible();
  await expect(page.getByRole('img', { name: 'Código QR con el enlace a este recibo' })).toBeVisible();
  await page.getByRole('button', { name: 'Volver al kiosco' }).click();
  await expect(page).toHaveURL(/\/k\/cowork$/);
});

test('el celular recuerda que es la máquina y se puede olvidar', async ({ context }) => {
  const machine = await openMachine(context, 'casillero-a');
  await expect(machine).toHaveURL(/\/m\/casillero-a$/); // el token ya no está en la URL
  await machine.reload();
  await expect(machine.getByRole('main').getByText('Conectada a Prende')).toBeVisible();

  // El manifiesto apunta a ESTA máquina: instalada, el ícono abre /m/casillero-a.
  const href = await machine.locator('link[rel="manifest"]').getAttribute('href');
  const manifest = await (await machine.request.get(href ?? '')).json();
  expect(manifest).toMatchObject({ start_url: '/m/casillero-a', display: 'fullscreen' });

  machine.once('dialog', (d) => void d.accept());
  await machine.getByRole('button', { name: 'Olvidar este celular' }).click();
  await expect(machine.getByRole('heading', { name: /Conectar la máquina/ })).toBeVisible();
  await machine.reload();
  await expect(machine.getByRole('heading', { name: /Conectar la máquina/ })).toBeVisible();
});

test('preparar el celular dice qué quedó listo (sin linterna en este equipo)', async ({ context }) => {
  const machine = await context.newPage();
  await machine.goto(`/m/lavadora-3#token=${deviceToken('lavadora-3')}`);
  await machine.getByRole('button', { name: 'Preparar este celular' }).click();
  const list = machine.getByRole('list').filter({ hasText: 'Linterna' });
  await expect(list.getByText(/Sonido: lista/)).toBeVisible();
  // La cámara falsa no tiene linterna: se dice en palabras y la máquina sigue funcionando.
  await expect(list.getByText(/Linterna: no disponible en este equipo/)).toBeVisible();
  await audit(machine);
});
