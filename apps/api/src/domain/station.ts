import { DomainError } from './errors.js';
import type { Money } from './money.js';

/**
 * Los cinco servicios del reto «Servicios que se activan solos» son la misma idea con otra unidad:
 * el pago compra una cantidad de algo que una máquina entrega sola.
 */
export type StationKind = 'print' | 'photo' | 'time' | 'locker' | 'session';

export type GrantUnit = 'page' | 'shot' | 'minute' | 'opening' | 'entry';

/** Lo que el pago da derecho a recibir. */
export interface Grant {
  quantity: number;
  unit: GrantUnit;
}

export interface Offer {
  id: string;
  label: string;
  price: Money;
  grant: Grant;
}

/**
 * Cómo llega lo comprado a la persona:
 * - push: el servidor le ordena a la máquina que se encienda (imprime, dispara, corre el tiempo, abre).
 * - pass: la persona recibe un código y la máquina lo valida al entrar (acceso por sesión).
 */
export type DeliveryMode = 'push' | 'pass';

export interface Station {
  /** Slug estable; aparece en la URL del kiosco y en el token del dispositivo. */
  id: string;
  name: string;
  kind: StationKind;
  /** Dónde está, en palabras (lo lee el lector de pantalla). */
  place: string;
  offers: Offer[];
  /** En pausa: no vende (mantenimiento, sin papel). Las recargas de un uso en curso sí se aceptan. */
  paused?: boolean;
}

const UNIT_BY_KIND: Record<StationKind, GrantUnit> = {
  print: 'page',
  photo: 'shot',
  time: 'minute',
  locker: 'opening',
  session: 'entry',
};

/** La unidad que compra cada tipo de máquina (hojas, fotos, minutos…). */
export function unitOf(kind: StationKind): GrantUnit {
  return UNIT_BY_KIND[kind];
}

/** «Cabina Plaza Norte» → «cabina-plaza-norte»: el id de la URL del kiosco y del token. */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
    .replace(/-+$/, '');
  return slug.length >= 2 ? slug : 'maquina';
}

export function deliveryModeOf(kind: StationKind): DeliveryMode {
  return kind === 'session' ? 'pass' : 'push';
}

/** Solo el tiempo de uso se puede extender pagando otra vez mientras corre. */
export function isExtendable(kind: StationKind): boolean {
  return kind === 'time';
}

/**
 * Una sola persona a la vez (iteración 7, ADR 0012): mientras alguien usa la lavadora, quien paga
 * después espera en la fila del servidor y su orden no sale hasta que la máquina queda libre.
 */
export function isExclusive(kind: StationKind): boolean {
  return kind === 'time';
}

export function validateStation(station: Station): Station {
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(station.id)) {
    throw new DomainError('INVALID_STATION', `Id de estación inválido: «${station.id}»`);
  }
  if (station.offers.length === 0) {
    throw new DomainError('INVALID_STATION', `La estación ${station.id} no tiene ofertas`);
  }
  const ids = new Set<string>();
  for (const offer of station.offers) {
    if (ids.has(offer.id)) throw new DomainError('INVALID_STATION', `Oferta repetida: ${offer.id}`);
    ids.add(offer.id);
    if (offer.price.isZero())
      throw new DomainError('INVALID_STATION', `La oferta ${offer.id} no cuesta nada`);
    if (!Number.isSafeInteger(offer.grant.quantity) || offer.grant.quantity < 1) {
      throw new DomainError('INVALID_STATION', `La oferta ${offer.id} no da nada`);
    }
    if (offer.grant.unit !== UNIT_BY_KIND[station.kind]) {
      throw new DomainError(
        'INVALID_STATION',
        `La oferta ${offer.id} usa «${offer.grant.unit}» y la estación es de tipo ${station.kind}`,
      );
    }
  }
  return station;
}

export function findOffer(station: Station, offerId: string): Offer {
  const offer = station.offers.find((o) => o.id === offerId);
  if (!offer) throw new DomainError('UNKNOWN_OFFER', 'Esa opción no existe en esta máquina');
  return offer;
}

const UNIT_WORDS: Record<GrantUnit, [string, string]> = {
  page: ['hoja', 'hojas'],
  shot: ['foto', 'fotos'],
  minute: ['minuto', 'minutos'],
  opening: ['apertura', 'aperturas'],
  entry: ['entrada', 'entradas'],
};

/** «3 fotos», «1 minuto»: pensado para leerse en voz alta. */
export function describeGrant(grant: Grant): string {
  const [one, many] = UNIT_WORDS[grant.unit];
  return `${grant.quantity} ${grant.quantity === 1 ? one : many}`;
}
