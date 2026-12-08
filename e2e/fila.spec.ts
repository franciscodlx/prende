import { expect, test } from '@playwright/test';
import { ADMIN_TOKEN } from '../playwright.config';
import { audit, deviceToken, payInSimulator } from './helpers';

// Iteración 7: una persona a la vez. Quien paga con la lavadora ocupada sabe ANTES de pagar cuándo le
// toca, espera en la fila del servidor sin gastar sus minutos y su recibo le avisa cuando enciende.

test('fila visible: ocupada → apartar turno → «¡Te toca!» al terminar el uso anterior', async ({
  page,
  context,
  request,
}, info) => {
  // Lavadora propia de esta prueba: no comparte fila con las demás.
  const created = await request.post('/api/admin/stations', {
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    data: {
      name: `Fila ${info.project.name}`,
      kind: 'time',
      place: 'Lavandería',
      offers: [{ label: '15 minutos', price: 2, quantity: 15 }],
    },
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { id: string }).id;

  const machine = await context.newPage();
  await machine.goto(`/m/${id}#token=${deviceToken(id)}`);
  await expect(machine.getByRole('main').getByText('Conectada a Prende')).toBeVisible();

  // Ana enciende la lavadora.
  await page.goto(`/k/${id}`);
  await expect(page.getByRole('main').getByText(/Ocupada ahora/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Pagar con CoDi' }).click();
  await payInSimulator(page);
  await expect(page.getByRole('heading', { name: '¡Se prendió!' })).toBeVisible();
  const anaPurchase = page.url().split('/r/')[1] ?? '';

  // Beto llega: el kiosco le dice que está ocupada, su lugar y que sus minutos no se gastan esperando.
  const beto = await context.newPage();
  await beto.goto(`/k/${id}`);
  await expect(
    beto.getByRole('main').getByText(/Ocupada ahora\. Si pagas ahora, eres la siguiente/),
  ).toBeVisible();
  await audit(beto);
  await beto.getByRole('button', { name: 'Pagar y apartar mi turno' }).click();
  await payInSimulator(beto);
  await expect(beto.getByRole('heading', { name: 'Estás en la fila' })).toBeVisible();
  await expect(beto.getByRole('main').getByText(/eres la primera en la fila/)).toBeVisible();
  await expect(beto.getByLabel('Lugar 1')).toBeVisible();
  await audit(beto);

  // La lavadora termina el uso de Ana → la orden de Beto sale sola y su recibo lo avisa.
  const ana = (await (await request.get(`/api/purchases/${anaPurchase}`)).json()) as {
    activation: { id: string };
  };
  const done = await request.post(`/api/devices/${id}/activations/${ana.activation.id}/report`, {
    headers: { Authorization: `Bearer ${deviceToken(id)}` },
    data: { outcome: 'done' },
  });
  expect(done.status()).toBe(204);
  await expect(beto.getByRole('heading', { name: '¡Se prendió!' })).toBeVisible({ timeout: 10_000 });
  await expect(beto.getByRole('main').getByText(/^1[45]:\d\d$/)).toBeVisible();
});
