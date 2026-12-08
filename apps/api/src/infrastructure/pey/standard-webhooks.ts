import { createHmac, timingSafeEqual } from 'node:crypto';
import { InvalidSignatureError } from '../../application/errors.js';

/** Tolerancia de reloj del estándar (y del SDK oficial): 5 minutos. */
export const DEFAULT_TOLERANCE_SECONDS = 5 * 60;

/**
 * Standard Webhooks (https://www.standardwebhooks.com), el esquema que usa Pey:
 *   firma = "v1," + base64(HMAC-SHA256(clave, `${webhook-id}.${webhook-timestamp}.${cuerpo}`))
 * La clave es el base64 que sigue a "whsec_". Se verifica SIEMPRE sobre el cuerpo crudo.
 */
export class StandardWebhooks {
  private readonly key: Buffer;

  constructor(
    secret: string,
    private readonly toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
  ) {
    const encoded = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
    this.key = Buffer.from(encoded, 'base64');
    if (this.key.length === 0) throw new Error('Secreto de webhook vacío');
  }

  sign(id: string, timestampSeconds: number, body: string): string {
    const mac = createHmac('sha256', this.key).update(`${id}.${timestampSeconds}.${body}`).digest('base64');
    return `v1,${mac}`;
  }

  /** Devuelve el webhook-id autenticado o lanza InvalidSignatureError. */
  verify(body: string, headers: Record<string, string | undefined>, now: Date = new Date()): string {
    const id = headers['webhook-id'];
    const timestamp = headers['webhook-timestamp'];
    const signatures = headers['webhook-signature'];
    if (!id || !timestamp || !signatures) throw new InvalidSignatureError('faltan encabezados webhook-*');

    const ts = Number(timestamp);
    if (!Number.isInteger(ts)) throw new InvalidSignatureError('webhook-timestamp no es un entero');
    const skew = Math.abs(Math.floor(now.getTime() / 1000) - ts);
    if (skew > this.toleranceSeconds)
      throw new InvalidSignatureError('mensaje fuera de la ventana de tiempo');

    const expected = Buffer.from(this.sign(id, ts, body).slice('v1,'.length), 'base64');
    // El encabezado puede traer varias firmas separadas por espacio (rotación de secretos).
    const ok = signatures.split(' ').some((candidate) => {
      const [version, value] = candidate.split(',', 2);
      if (version !== 'v1' || !value) return false;
      const given = Buffer.from(value, 'base64');
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
    if (!ok) throw new InvalidSignatureError('ninguna firma coincide');
    return id;
  }
}
