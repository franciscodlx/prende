import { DomainError } from '../../domain/errors.js';
import { Money } from '../../domain/money.js';
import {
  type Offer,
  slugify,
  type Station,
  type StationKind,
  unitOf,
  validateStation,
} from '../../domain/station.js';
import { NotFoundError } from '../errors.js';
import type { IdGenerator, StationRepository } from '../ports.js';

export interface OfferInput {
  /** Presente al editar una opción existente; nueva si falta. */
  id?: string;
  label: string;
  /** Pesos (borde); dentro del dominio, centavos. */
  price: number;
  quantity: number;
}

export interface StationInput {
  name: string;
  kind: StationKind;
  place: string;
  offers: OfferInput[];
}

const MAX_STATIONS = 50;

/**
 * El operador da de alta y ajusta sus máquinas sin tocar código (iteración 5, ADR 0010).
 *
 * - El id sale del nombre y NO cambia después: es la URL del kiosco, del cartel impreso y la base del
 *   token de la máquina. Renombrar no rompe nada de eso.
 * - El tipo tampoco cambia: las activaciones y órdenes en curso dependen de él. Otra máquina = alta nueva.
 * - Cambiar precios u opciones no toca lo ya vendido: cada compra guardó su copia de la oferta.
 * - No hay borrado: se pausa. El historial de ventas sigue apuntando a la estación.
 */
export class ManageStations {
  constructor(
    private readonly stations: StationRepository,
    private readonly ids: IdGenerator,
  ) {}

  create(input: StationInput): Station {
    if (this.stations.list().length >= MAX_STATIONS) {
      throw new DomainError('INVALID_STATION', `Máximo ${MAX_STATIONS} máquinas`);
    }
    const station = validateStation({
      id: this.uniqueId(slugify(input.name)),
      name: input.name.trim(),
      kind: input.kind,
      place: input.place.trim(),
      offers: this.offers(input.kind, input.offers, []),
      paused: false,
    });
    this.stations.save(station);
    return station;
  }

  update(id: string, input: StationInput): Station {
    const current = this.require(id);
    if (input.kind !== current.kind) {
      throw new DomainError(
        'INVALID_STATION',
        'El tipo de máquina no se puede cambiar: da de alta otra máquina',
      );
    }
    const station = validateStation({
      ...current,
      name: input.name.trim(),
      place: input.place.trim(),
      offers: this.offers(current.kind, input.offers, current.offers),
    });
    this.stations.save(station);
    return station;
  }

  setPaused(id: string, paused: boolean): Station {
    const station = { ...this.require(id), paused };
    this.stations.save(station);
    return station;
  }

  private require(id: string): Station {
    const station = this.stations.findById(id);
    if (!station) throw new NotFoundError('Estación');
    return station;
  }

  private offers(kind: StationKind, input: OfferInput[], existing: Offer[]): Offer[] {
    const known = new Set(existing.map((o) => o.id));
    return input.map((o) => ({
      id: o.id && known.has(o.id) ? o.id : `o-${this.ids.newId().replace(/-/g, '').slice(0, 8)}`,
      label: o.label.trim(),
      price: Money.fromPesos(o.price),
      grant: { quantity: o.quantity, unit: unitOf(kind) },
    }));
  }

  private uniqueId(base: string): string {
    let id = base;
    for (let n = 2; this.stations.findById(id); n++) id = `${base}-${n}`;
    return id;
  }
}
