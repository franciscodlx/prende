import type { Activation } from '../../domain/activation.js';

import type { Purchase } from '../../domain/purchase.js';
import { deliveryModeOf, describeGrant, type Station } from '../../domain/station.js';
import { NotFoundError } from '../errors.js';
import type {
  ActivationRepository,
  Clock,
  DevicePresence,
  PurchaseRepository,
  StationCatalog,
} from '../ports.js';
import type { LineInfo, LineSpot, StationLine } from './station-line.js';

// Vistas de solo lectura: montos en pesos y textos listos para pantalla y lector de pantalla.

export interface StationView {
  id: string;
  name: string;
  kind: Station['kind'];
  place: string;
  mode: 'push' | 'pass';
  online: boolean;
  paused: boolean;
  /** Solo máquinas de una persona a la vez: ocupación y fila, sin datos de nadie. */
  line: LineInfo | null;
  offers: {
    id: string;
    label: string;
    price: number;
    priceText: string;
    quantity: number;
    grantText: string;
  }[];
}

export function toStationView(station: Station, online: boolean, line: LineInfo | null = null): StationView {
  return {
    id: station.id,
    name: station.name,
    kind: station.kind,
    place: station.place,
    mode: deliveryModeOf(station.kind),
    online,
    paused: station.paused ?? false,
    line,
    offers: station.offers.map((o) => ({
      id: o.id,
      label: o.label,
      price: o.price.toPesos(),
      priceText: o.price.format(),
      quantity: o.grant.quantity,
      grantText: describeGrant(o.grant),
    })),
  };
}

export interface ActivationView {
  id: string;
  /** Compra original: enlaza a su rayos X en el operador. */
  purchaseId: string;
  stationId: string;
  kind: Station['kind'];
  status: Activation['status'];
  grantText: string;
  /** Solo pases; se muestra únicamente en el recibo privado de quien pagó. */
  accessCode: string | null;
  remaining: number | null;
  startedAt: string | null;
  endsAt: string | null;
  remainingSeconds: number | null;
  finishedAt: string | null;
  detail: string | null;
  canExtend: boolean;
  attempts: number;
  /** Falla atendida por el operador: la nota se muestra en el recibo. */
  resolution: { note: string; at: string } | null;
  /** En fila: lugar y hora estimada en que enciende. */
  line: LineSpot | null;
  /** La máquina no ha confirmado la orden en el tiempo esperado (ADR 0016). */
  stuck: boolean;
}

export function toActivationView(
  a: Activation,
  now: Date,
  includeCode: boolean,
  line: LineSpot | null = null,
  stuck = false,
): ActivationView {
  const s = a.toSnapshot();
  return {
    id: s.id,
    purchaseId: a.purchaseId,
    stationId: s.stationId,
    kind: s.kind,
    status: s.status,
    grantText: describeGrant(s.grant),
    accessCode: includeCode ? s.accessCode : null,
    remaining: s.remaining,
    startedAt: s.startedAt,
    endsAt: s.endsAt,
    remainingSeconds: a.remainingSeconds(now),
    finishedAt: s.finishedAt,
    detail: s.detail,
    canExtend: a.canExtend(),
    attempts: a.attempts,
    resolution: s.resolution ?? null,
    line,
    stuck,
  };
}

export interface PurchaseView {
  id: string;
  station: { id: string; name: string; kind: Station['kind']; place: string };
  offerLabel: string;
  grantText: string;
  amount: number;
  amountText: string;
  channel: Purchase['channel'];
  numRef: string;
  qrString: string | null;
  phoneMasked: string | null;
  status: Purchase['status'];
  expired: boolean;
  expiresAt: string;
  paidAt: string | null;
  extendsActivationId: string | null;
  activation: ActivationView | null;
  /** Tira de la cabina de retratos, cuando ya la subió la máquina. */
  photoUrl: string | null;
}

/** Recibo de la compra. El id es un UUID inadivinable: el enlace funciona como recibo privado. */
export class GetPurchaseView {
  constructor(
    private readonly catalog: StationCatalog,
    private readonly purchases: PurchaseRepository,
    private readonly activations: ActivationRepository,
    private readonly clock: Clock,
    private readonly hasPhoto: (activationId: string) => boolean = () => false,
    private readonly line?: Pick<StationLine, 'spot'>,
    private readonly isStuck: (activation: Activation) => boolean = () => false,
  ) {}

  execute(id: string): PurchaseView {
    const purchase = this.purchases.findById(id);
    if (!purchase) throw new NotFoundError('Compra');
    const s = purchase.toSnapshot();
    const station = this.catalog.findById(s.stationId);
    const activation =
      this.activations.findByPurchaseId(id) ??
      (s.extendsActivationId ? this.activations.findById(s.extendsActivationId) : null);
    const now = this.clock.now();
    return {
      id: s.id,
      station: {
        id: s.stationId,
        name: station?.name ?? s.stationId,
        kind: s.stationKind,
        place: station?.place ?? '',
      },
      offerLabel: s.offerLabel,
      grantText: describeGrant(s.grant),
      amount: purchase.price.toPesos(),
      amountText: purchase.price.format(),
      channel: s.channel,
      numRef: s.numRef,
      qrString: s.status === 'AWAITING_PAYMENT' ? s.qrString : null,
      phoneMasked: s.phoneMasked,
      status: s.status,
      expired: purchase.isExpired(now),
      expiresAt: s.expiresAt,
      paidAt: s.paidAt,
      extendsActivationId: s.extendsActivationId,
      activation: activation
        ? toActivationView(
            activation,
            now,
            true,
            this.line?.spot(activation) ?? null,
            activation.status === 'QUEUED' && this.isStuck(activation),
          )
        : null,
      photoUrl:
        activation?.purchaseId === id && this.hasPhoto(activation.id) ? `/api/purchases/${id}/photo` : null,
    };
  }
}

export class ListStations {
  constructor(
    private readonly catalog: StationCatalog,
    private readonly presence: DevicePresence,
    private readonly line?: Pick<StationLine, 'info'>,
  ) {}

  execute(): StationView[] {
    return this.catalog
      .list()
      .map((s) => toStationView(s, this.presence.isOnline(s.id), this.line?.info(s.id) ?? null));
  }

  one(id: string): StationView {
    const station = this.catalog.findById(id);
    if (!station) throw new NotFoundError('Estación');
    return toStationView(station, this.presence.isOnline(id), this.line?.info(id) ?? null);
  }
}

/** Tablero del operador: lo encendido recientemente, sin códigos de acceso. */
export class ListActivations {
  constructor(
    private readonly activations: ActivationRepository,
    private readonly clock: Clock,
  ) {}

  execute(limit = 50): ActivationView[] {
    const now = this.clock.now();
    return this.activations.list(limit).map((a) => toActivationView(a, now, false));
  }
}
