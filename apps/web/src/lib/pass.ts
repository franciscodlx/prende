/**
 * QR del pase de acceso: el recibo lo muestra y la entrada lo escanea. Lleva la estación para que un
 * pase de otro lugar no se intente siquiera canjear aquí.
 */
export const passQrValue = (stationId: string, code: string): string => `PRENDE:${stationId}:${code}`;

/** El código de 6 dígitos si el QR es un pase de ESTA estación; si no, null. */
export function parsePassQr(text: string, stationId: string): string | null {
  const m = /^PRENDE:([a-z0-9-]+):(\d{6})$/.exec(text.trim());
  return m?.[1] === stationId ? (m[2] ?? null) : null;
}

/**
 * La cámara ve el mismo QR muchas veces por segundo; cada canje gasta una entrada. Un código ya
 * leído se ignora durante la ventana, así una persona que se queda frente al lector no gasta su pase.
 */
export class ScanGuard {
  private readonly seen = new Map<string, number>();
  constructor(
    private readonly windowMs = 8000,
    private readonly now: () => number = Date.now,
  ) {}

  allow(code: string): boolean {
    const t = this.now();
    for (const [c, at] of this.seen) if (t - at > this.windowMs) this.seen.delete(c);
    if (this.seen.has(code)) return false;
    this.seen.set(code, t);
    return true;
  }
}
