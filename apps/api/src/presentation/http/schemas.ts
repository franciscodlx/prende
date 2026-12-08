import { z } from 'zod';

export const createPurchaseBody = z.object({
  stationId: z.string().min(1).max(40),
  offerId: z.string().min(1).max(40),
  channel: z.enum(['qr', 'push']),
  phone: z.string().max(20).optional(),
  extendsActivationId: z.uuid().optional(),
});

export const ackBody = z.object({
  result: z.enum(['ok', 'failed']),
  detail: z.string().max(200).optional(),
});

export const reportBody = z.object({
  outcome: z.enum(['done', 'failed']),
  detail: z.string().max(200).optional(),
});

export const redeemBody = z.object({ code: z.string().min(1).max(12) });

export const simulateBody = z.object({
  purchaseId: z.string().min(1),
  amount: z.number().positive().optional(),
  deliveries: z.number().int().min(0).max(5).optional(),
});

const pesos = z
  .number({ error: 'El precio debe ser un número' })
  .min(1, 'El precio mínimo es $1 (CoDi)')
  .max(10_000, 'El precio máximo es $10,000')
  .refine((p) => Math.abs(p * 100 - Math.round(p * 100)) < 1e-6, 'El precio admite hasta centavos');

export const stationBody = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Escribe el nombre de la máquina')
    .max(40, 'Nombre de 40 caracteres como máximo'),
  kind: z.enum(['print', 'photo', 'time', 'locker', 'session'], { error: 'Elige el tipo de máquina' }),
  place: z.string().trim().max(120, 'Ubicación de 120 caracteres como máximo').default(''),
  offers: z
    .array(
      z.object({
        id: z.string().max(40).optional(),
        label: z
          .string()
          .trim()
          .min(1, 'Cada opción necesita un nombre')
          .max(60, 'Opción de 60 caracteres como máximo'),
        price: pesos,
        quantity: z
          .number({ error: 'La cantidad debe ser un número' })
          .int('La cantidad debe ser entera')
          .min(1, 'La cantidad mínima es 1')
          .max(1440, 'La cantidad máxima es 1440'),
      }),
    )
    .min(1, 'Agrega al menos una opción')
    .max(6, 'Máximo 6 opciones por máquina'),
});

export const pauseBody = z.object({ paused: z.boolean() });

export const salesQuery = z
  .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })
  .refine((q) => Date.parse(q.from) < Date.parse(q.to), 'El periodo está al revés')
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 92 * 86_400_000, 'Máximo 92 días por reporte');

export const resolveBody = z.object({
  note: z
    .string()
    .trim()
    .min(3, 'Escribe qué se hizo, por ejemplo «Devolví $1 en efectivo»')
    .max(200, 'Nota de 200 caracteres como máximo'),
});
