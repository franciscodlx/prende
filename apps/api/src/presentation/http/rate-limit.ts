import type { NextFunction, Request, Response } from 'express';

/**
 * Ventana fija por clave (la IP del cliente, tal como la entrega Cloudflare). En memoria: Prende corre
 * como un solo proceso; reiniciar solo regala una ventana limpia. Iteración 8, ADR 0013.
 */
export class FixedWindowLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    readonly max: number,
    readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** ¿Ya agotó su ventana? No cuenta como intento. */
  blocked(key: string): number | null {
    const entry = this.hits.get(key);
    const t = this.now();
    if (!entry || entry.resetAt <= t || entry.count < this.max) return null;
    return Math.ceil((entry.resetAt - t) / 1000);
  }

  /** Cuenta un intento. Devuelve los segundos de espera si se pasó del tope; null si entra. */
  hit(key: string): number | null {
    const t = this.now();
    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= t) {
      if (this.hits.size > 10_000) this.sweep(t);
      entry = { count: 0, resetAt: t + this.windowMs };
      this.hits.set(key, entry);
    }
    entry.count += 1;
    return entry.count > this.max ? Math.ceil((entry.resetAt - t) / 1000) : null;
  }

  private sweep(t: number): void {
    for (const [key, entry] of this.hits) if (entry.resetAt <= t) this.hits.delete(key);
  }
}

/**
 * Quién es el cliente. En producción el contenedor solo escucha en 127.0.0.1 y lo único que llega es
 * el túnel: Cloudflare pone CF-Connecting-IP en su borde (sobrescribe la que mande el cliente). Sin
 * ese encabezado (desarrollo, pruebas) se usa la IP de la conexión. Si no se usara, todos los
 * visitantes compartirían la IP del túnel y un solo tope.
 */
export function clientKey(req: Request): string {
  return req.get('cf-connecting-ip') ?? req.ip ?? req.socket.remoteAddress ?? 'desconocido';
}

export function tooMany(res: Response, retryAfter: number, message: string): void {
  res.setHeader('Retry-After', String(retryAfter));
  res.status(429).json({ error: { type: 'TOO_MANY_REQUESTS', message } });
}

/** Cada petición cuenta. */
export function limitPerClient(limiter: FixedWindowLimiter, message: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const wait = limiter.hit(clientKey(req));
    if (wait === null) {
      next();
      return;
    }
    tooMany(res, wait, message);
  };
}
