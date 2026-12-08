import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Rutas del operador: Bearer ADMIN_TOKEN. EventSource no manda encabezados, así que los
 * streams aceptan ?token= (solo por HTTPS a través del túnel).
 */
export function requireAdmin(adminToken: string) {
  const expected = digest(adminToken);
  return (req: Request, res: Response, next: NextFunction): void => {
    const given = bearerOf(req);
    if (given && timingSafeEqual(digest(given), expected)) {
      next();
      return;
    }
    res.status(401).json({ error: { type: 'UNAUTHORIZED', message: 'Token del operador requerido' } });
  };
}

/** Token de la petición: encabezado Bearer o ?token= (EventSource no manda encabezados). */
export function bearerOf(req: Request): string | undefined {
  const header = req.get('authorization');
  if (header?.startsWith('Bearer ')) return header.slice('Bearer '.length);
  return typeof req.query['token'] === 'string' ? req.query['token'] : undefined;
}
