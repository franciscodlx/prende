import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type {
  Clock,
  DeviceAuth,
  DevicePresence,
  IdGenerator,
  PhoneFingerprint,
} from '../../application/ports.js';

export const systemClock: Clock = { now: () => new Date() };

export const cryptoIds: IdGenerator = {
  // UUID v4: también es el enlace privado del recibo, así que debe ser inadivinable.
  newId: () => randomUUID(),
  numericRef: () => String(randomInt(1_000_000, 10_000_000)),
  accessCode: () => String(randomInt(0, 1_000_000)).padStart(6, '0'),
};

/**
 * Token de máquina = HMAC-SHA256(DEVICE_SECRET, stationId) en base64url (ADR 0003).
 * Sin tabla de credenciales: se deriva, se imprime una vez con `pnpm device:token <estación>` y
 * rotar DEVICE_SECRET invalida todos.
 */
/** Huella del celular: HMAC con un dominio propio («prende-phone:») para no mezclarse con los tokens. */
export class HmacPhoneFingerprint implements PhoneFingerprint {
  constructor(private readonly secret: string) {}

  of(digits: string): string {
    return createHmac('sha256', this.secret).update(`prende-phone:${digits}`).digest('base64url');
  }
}

export class HmacDeviceAuth implements DeviceAuth {
  constructor(private readonly secret: string) {
    if (secret.length < 16) throw new Error('DEVICE_SECRET debe tener al menos 16 caracteres');
  }

  tokenFor(stationId: string): string {
    return createHmac('sha256', this.secret).update(`prende-device:${stationId}`).digest('base64url');
  }

  verify(stationId: string, token: string): boolean {
    const expected = Buffer.from(this.tokenFor(stationId));
    const given = Buffer.from(token);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
}

/** Cuenta conexiones vivas por estación (una máquina puede reconectar antes de que cierre la anterior). */
export class InMemoryPresence implements DevicePresence {
  private readonly connections = new Map<string, number>();

  connect(stationId: string): () => void {
    this.connections.set(stationId, (this.connections.get(stationId) ?? 0) + 1);
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      const left = (this.connections.get(stationId) ?? 1) - 1;
      if (left <= 0) this.connections.delete(stationId);
      else this.connections.set(stationId, left);
    };
  }

  isOnline(stationId: string): boolean {
    return (this.connections.get(stationId) ?? 0) > 0;
  }
}
