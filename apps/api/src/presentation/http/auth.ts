import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { clientKey, type FixedWindowLimiter, tooMany } from './rate-limit.js';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Rutas del operador: Bearer ADMIN_TOKEN. EventSource no manda encabezados, así que los
 * streams aceptan ?token= (solo por HTTPS a través del túnel).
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

/** Token de la petición: encabezado Bearer o ?token= (EventSource no manda encabezados). */
export function bearerOf(req: Request): string | undefined {
  const header = req.get('authorization');
  if (header?.startsWith('Bearer ')) return header.slice('Bearer '.length);
  return typeof req.query['token'] === 'string' ? req.query['token'] : undefined;
}
