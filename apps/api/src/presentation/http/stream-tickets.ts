import { randomBytes } from 'node:crypto';

/**
 * Boletos de un solo uso para abrir streams SSE (iteración 12, ADR 0017). EventSource no puede mandar
 * encabezados, así que antes el token del operador o de la máquina viajaba en `?token=`: una credencial
 * de larga vida en una URL que ven proxies y registros. Ahora la URL lleva un boleto que vale 60 s y una
 * sola conexión; el token sigue viajando solo en el encabezado Authorization.
 */
export class StreamTickets {
  private readonly tickets = new Map<string, { scope: string; expiresAt: number }>();

  constructor(
    private readonly ttlMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  issue(scope: string): string {
    this.sweep();
    const ticket = randomBytes(24).toString('base64url');
    this.tickets.set(ticket, { scope, expiresAt: this.now() + this.ttlMs });
    return ticket;
  }

  /** Lo consume: un boleto abre UNA conexión, aunque sea del alcance correcto. */
  redeem(ticket: unknown, scope: string): boolean {
    if (typeof ticket !== 'string') return false;
    const entry = this.tickets.get(ticket);
    if (!entry) return false;
    this.tickets.delete(ticket);
    return entry.scope === scope && entry.expiresAt > this.now();
  }

  private sweep(): void {
    if (this.tickets.size < 1000) return;
    const t = this.now();
    for (const [k, v] of this.tickets) if (v.expiresAt <= t) this.tickets.delete(k);
  }
}
