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
