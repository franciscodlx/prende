import { expect, test } from '@playwright/test';
import { audit, buyInKiosk, freshWasher, openMachine, payInSimulator } from './helpers';

test('imprime al pagar: kiosco → pago → la impresora imprime y el recibo dice «¡Listo!»', async ({
  page,
  context,
}) => {
  const printer = await openMachine(context, 'imprime');
  await expect(printer.getByRole('main').getByText(/Esperando un pago/)).toBeVisible();

  await buyInKiosk(page, 'imprime', /1 hoja blanco y negro/);
  await expect(page.getByRole('img', { name: /Código QR CoDi para pagar \$1\.00/ })).toBeVisible();
  await payInSimulator(page);

  await expect(printer.getByRole('main').getByText(/Imprimiendo: 1 hoja/)).toBeVisible();
  await expect(page.getByRole('heading', { name: '¡Listo!' })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('main').getByText('Recoge tus hojas en la bandeja.')).toBeVisible();
  // El lector de pantalla también lo escucha (anunciador único).
  await expect(page.getByTestId('announcer')).toHaveText(/Recoge tus hojas/);
  await expect(printer.getByRole('main').getByText(/¡Listo!/)).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Máquina encendida' })).toContainText('(hecho)');
});

test('no cobra si la máquina está desconectada', async ({ page }) => {
  await page.goto('/k/retratos');
  await expect(
    page.getByRole('main').getByText('Máquina desconectada: no se puede cobrar ahora'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Máquina desconectada' })).toBeDisabled();
});

test('casillero: al recargar la pantalla de la máquina no se vuelve a abrir', async ({ page, context }) => {
  const locker = await openMachine(context, 'casillero-a');
  await buyInKiosk(page, 'casillero-a', /Recoger mi pedido/);
  await payInSimulator(page);
  await expect(page.getByRole('heading', { name: '¡Listo!' })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('main').getByText(/El casillero está abierto/)).toBeVisible();

  await locker.reload();
  await expect(locker.getByRole('main').getByText('Conectada a Prende')).toBeVisible();
  await expect(locker.getByRole('main').getByText(/Esperando un pago/)).toBeVisible();
});

test('tiempo de uso: corre al encender y se recarga sin apagar', async ({ page, context, request }) => {
  const washer = await freshWasher(request, 'Recorrido');
  await openMachine(context, washer);
  await buyInKiosk(page, washer, /1 minuto \(prueba\)/);
  await payInSimulator(page);
  await expect(page.getByRole('heading', { name: '¡Se prendió!' })).toBeVisible();
  await expect(page.getByRole('main').getByText(/^0[01]:\d\d$/)).toBeVisible();

  await page.getByRole('button', { name: 'Agregar 15 minutos · $2.00' }).click();
  await expect(page.getByRole('heading', { name: 'Paga para encender' })).toBeVisible();
  await payInSimulator(page);
  await expect(page.getByRole('heading', { name: '¡Se prendió!' })).toBeVisible();
  await expect(page.getByRole('main').getByText(/^1[56]:\d\d$/)).toBeVisible();
  await expect(
    page
      .getByRole('main')
      .getByText(/16 minutos/)
      .first(),
  ).toBeVisible();
});

test('acceso por sesión: el recibo da el código y la entrada lo valida una vez', async ({
  page,
  context,
}) => {
  await buyInKiosk(page, 'cowork', /Pase de 1 entrada/);
  await payInSimulator(page);
  const code = await page.locator('.code').textContent();
  expect(code).toMatch(/^\d{6}$/);

  const gate = await context.newPage();
  await gate.goto(`/m/cowork#token=${(await import('./helpers')).deviceToken('cowork')}`);
  await gate.getByLabel('Código de acceso').fill(code ?? '');
  await gate.getByRole('button', { name: 'Entrar' }).click();
  await expect(gate.getByRole('main').getByText('Adelante. Te quedan 0 entradas.')).toBeVisible();
  await gate.getByLabel('Código de acceso').fill(code ?? '');
  await gate.getByRole('button', { name: 'Entrar' }).click();
  await expect(gate.getByRole('main').getByText(/Código no válido/)).toBeVisible();
  await expect(page.getByRole('heading', { name: '¡Listo!' })).toBeVisible();
});

test('si la máquina falla, el recibo lo dice y el pago queda registrado', async ({ page, context }) => {
  const booth = await openMachine(context, 'retratos');
  await booth.getByLabel(/Simular una falla/).check();
  await buyInKiosk(page, 'retratos', /Tira de 4 fotos/);
  await payInSimulator(page);
  await expect(page.getByRole('heading', { name: 'Algo falló en la máquina' })).toBeVisible();
  await expect(page.getByRole('main').getByText(/tu pago está registrado/)).toBeVisible();
});

test('pago por notificación al celular', async ({ page, context }) => {
  await openMachine(context, 'imprime');
  await page.goto('/k/imprime');
  await page.getByRole('radio', { name: 'Notificación a mi celular' }).check();
  await page.getByLabel('Celular con la app de tu banco').fill('55 1234 5678');
  await page.getByRole('button', { name: 'Pagar con CoDi' }).click();
  await expect(page.getByRole('main').getByText(/Revisa la app de tu banco en ••• ••• 5678/)).toBeVisible();
  await payInSimulator(page);
  await expect(page.getByRole('heading', { name: '¡Listo!' })).toBeVisible({ timeout: 10_000 });
});

test('tope por celular: el kiosco lo explica y ofrece el QR sin perder lo elegido', async ({
  page,
  context,
}) => {
  await openMachine(context, 'imprime');
  // El tope real lo prueba la API; aquí se simula su respuesta para ver la pantalla.
  await page.route('**/api/purchases', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 429,
          contentType: 'application/json',
          headers: { 'Retry-After': '600' },
          body: JSON.stringify({
            error: {
              type: 'TOO_MANY_REQUESTS',
              message:
                'Ya enviamos varios cobros a ese celular. Espera unos minutos o paga con el código QR.',
            },
          }),
        })
      : route.continue(),
  );
  await page.goto('/k/imprime');
  await page.getByRole('radio', { name: /10 hojas/ }).check();
  await page.getByRole('radio', { name: 'Notificación a mi celular' }).check();
  await page.getByLabel('Celular con la app de tu banco').fill('55 1234 5678');
  await page.getByRole('button', { name: 'Pagar con CoDi' }).click();
  await expect(page.getByRole('alert')).toHaveText(/paga con el código QR/);
  await expect(page.getByRole('radio', { name: 'Escanear QR' })).toBeChecked();
  await expect(page.getByRole('radio', { name: /10 hojas/ })).toBeChecked();
  await audit(page);
});
