import { DomainError } from './errors.js';

/** Tira de retratos que la cabina sube al terminar: una imagen JPEG por activación. */
export const PHOTO_MAX_BYTES = 4 * 1024 * 1024;
const PHOTO_MIN_BYTES = 1024;

/**
 * Solo aceptamos JPEG completo (inicio FFD8FF, fin FFD9) y de tamaño razonable: el servidor guarda y
 * sirve estos bytes tal cual, así que nunca algo que un navegador pudiera interpretar como HTML o SVG.
 */
export function validatePhoto(bytes: Uint8Array): void {
  if (bytes.length < PHOTO_MIN_BYTES || bytes.length > PHOTO_MAX_BYTES) {
    throw new DomainError('INVALID_PHOTO', 'La foto debe pesar entre 1 KB y 4 MB');
  }
  const jpeg =
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9;
  if (!jpeg) throw new DomainError('INVALID_PHOTO', 'La foto debe ser un JPEG completo');
}
