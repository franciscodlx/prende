import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { clientKey, type FixedWindowLimiter, tooMany } from './rate-limit.js';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Rutas del operador: Bearer ADMIN_TOKEN (los streams, con boleto: ADR 0017).
 */
export function requireAdmin(adminToken: string, failures?: FixedWindowLimiter) {
  const expected = digest(adminToken);
  return (req: Request, res: Response, next: NextFunction): void => {
    // Tras varios tokens equivocados desde el mismo cliente, ni se revisa: se espera la ventana.
    const wait = failures?.blocked(clientKey(req));
    if (wait) {
      tooMany(res, wait, 'Demasiados intentos con un token equivocado. Espera unos minutos.');
      return;
    }
    const given = bearerOf(req);
    if (given && timingSafeEqual(digest(given), expected)) {
      next();
      return;
    }
    failures?.hit(clientKey(req));
    res.status(401).json({ error: { type: 'UNAUTHORIZED', message: 'Token del operador requerido' } });
  };
}

/**
 * Token de la petición: SOLO el encabezado Authorization: Bearer. Los streams SSE (EventSource no manda
 * encabezados) usan boletos de un solo uso, nunca el token en la URL (ADR 0017).
 */
export function bearerOf(req: Request): string | undefined {
  const header = req.get('authorization');
  return header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;
}
