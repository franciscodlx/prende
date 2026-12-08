import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { StationCatalog } from '../../application/ports.js';
import { Money } from '../../domain/money.js';
import { type Station, validateStation } from '../../domain/station.js';

const stationSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(40),
  kind: z.enum(['print', 'photo', 'time', 'locker', 'session']),
  place: z.string().max(120).default(''),
  offers: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        label: z.string().min(1).max(60),
        price: z.number().positive().max(10_000),
        quantity: z.number().int().positive(),
        unit: z.enum(['page', 'shot', 'minute', 'opening', 'entry']),
      }),
    )
    .min(1),
});

export const catalogSchema = z.array(stationSchema).min(1);
export type CatalogFile = z.input<typeof catalogSchema>;

/**
 * Las cinco máquinas del reto, listas para la demo. Precios bajos a propósito: Pey no tiene
 * sandbox y en modo live se prueba con dinero real.
 */
export const DEMO_CATALOG: CatalogFile = [
  {
    id: 'imprime',
    name: 'Imprime al pagar',
    kind: 'print',
    place: 'Biblioteca, planta baja',
    offers: [
      { id: 'bn-1', label: '1 hoja blanco y negro', price: 1, quantity: 1, unit: 'page' },
      { id: 'bn-10', label: '10 hojas blanco y negro', price: 8, quantity: 10, unit: 'page' },
    ],
  },
  {
    id: 'retratos',
    name: 'Cabina de retratos',
    kind: 'photo',
    place: 'Plaza central, junto a la fuente',
    offers: [
      { id: 'tira-4', label: 'Tira de 4 fotos', price: 1, quantity: 4, unit: 'shot' },
      { id: 'tira-8', label: 'Dos tiras (8 fotos)', price: 2, quantity: 8, unit: 'shot' },
    ],
  },
  {
    id: 'lavadora-3',
    name: 'Lavadora 3',
    kind: 'time',
    place: 'Lavandería, pasillo izquierdo',
    offers: [
      { id: 'min-1', label: '1 minuto (prueba)', price: 1, quantity: 1, unit: 'minute' },
      { id: 'min-15', label: '15 minutos', price: 2, quantity: 15, unit: 'minute' },
      { id: 'min-30', label: '30 minutos', price: 3, quantity: 30, unit: 'minute' },
    ],
  },
  {
    id: 'casillero-a',
    name: 'Casillero A',
    kind: 'locker',
    place: 'Entrada de la tienda',
    offers: [{ id: 'recoger', label: 'Recoger mi pedido', price: 1, quantity: 1, unit: 'opening' }],
  },
  {
    id: 'cowork',
    name: 'Cowork Prende',
    kind: 'session',
    place: 'Segundo piso, torniquete',
    offers: [
      { id: 'pase-1', label: 'Pase de 1 entrada', price: 1, quantity: 1, unit: 'entry' },
      { id: 'pase-5', label: 'Paquete de 5 entradas', price: 4, quantity: 5, unit: 'entry' },
    ],
  },
];

export class StaticCatalog implements StationCatalog {
  private readonly stations: Station[];

  constructor(file: CatalogFile) {
    this.stations = catalogSchema.parse(file).map((s) =>
      validateStation({
        id: s.id,
        name: s.name,
        kind: s.kind,
        place: s.place,
        offers: s.offers.map((o) => ({
          id: o.id,
          label: o.label,
          price: Money.fromPesos(o.price),
          grant: { quantity: o.quantity, unit: o.unit },
        })),
      }),
    );
    const ids = new Set(this.stations.map((s) => s.id));
    if (ids.size !== this.stations.length) throw new Error('Hay estaciones con el mismo id');
  }

  /** Catálogo desde un JSON (STATIONS_FILE) o el de la demo. */
  static load(path?: string): StaticCatalog {
    if (!path) return new StaticCatalog(DEMO_CATALOG);
    return new StaticCatalog(JSON.parse(readFileSync(path, 'utf8')) as CatalogFile);
  }

  list(): Station[] {
    return [...this.stations];
  }

  findById(id: string): Station | null {
    return this.stations.find((s) => s.id === id) ?? null;
  }
}
