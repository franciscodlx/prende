import { DomainError } from '../../domain/errors.js';
import { MxPhone } from '../../domain/phone.js';
import { type PaymentChannel, Purchase } from '../../domain/purchase.js';
import { deliveryModeOf, describeGrant, findOffer } from '../../domain/station.js';
import { NotFoundError, TooManyRequestsError } from '../errors.js';
import type {
  ActivationRepository,
  Clock,
  CodiCharge,
  DevicePresence,
  IdGenerator,
  PaymentGateway,
  PaymentTrace,
  PhoneFingerprint,
  PurchaseRepository,
  StationCatalog,
} from '../ports.js';
import type { StationLine } from './station-line.js';

export interface CreatePurchaseInput {
  stationId: string;
  offerId: string;
  channel: PaymentChannel;
  /** Solo CODI_PUSH: el celular con la app del banco. */
  phone?: string;
  /** Recarga de tiempo: la activación en curso que se quiere extender. */
  extendsActivationId?: string;
}

export interface CreatePurchaseConfig {
  expiresInSeconds: number;
  /** No cobrar si la máquina no está conectada para cumplir (ADR 0003). */
  requireOnlineDevice: boolean;
  /** Tope de cobros por estación y minuto: el kiosco es público y el push llega a celulares reales. */
  maxPurchasesPerMinute: number;
  /**
   * Tope de cobros por notificación a un MISMO celular en `phoneWindowMinutes`, sin importar la
   * máquina: nadie usa Prende para bombardear la app del banco de otra persona (iteración 8).
   */
  maxPushPerPhone: number;
  phoneWindowMinutes: number;
}

/** CoDi limita el concepto a 40 caracteres. */
export const CONCEPT_MAX = 40;

export function buildConcept(stationName: string, what: string, numRef: string): string {
  const suffix = ` ${what} #${numRef}`;
  const room = CONCEPT_MAX - suffix.length;
  const name =
    stationName.length > room ? stationName.slice(0, Math.max(0, room - 1)).trimEnd() + '…' : stationName;
  return `${name}${suffix}`.slice(-CONCEPT_MAX);
}

/** Emite el cobro CoDi de una opción del kiosco: QR en pantalla o notificación al celular. */
export class CreatePurchase {
  constructor(
    private readonly deps: {
      catalog: StationCatalog;
      purchases: PurchaseRepository;
      activations: ActivationRepository;
      presence: DevicePresence;
      gateway: PaymentGateway;
      ids: IdGenerator;
      clock: Clock;
      config: CreatePurchaseConfig;
      /** Fila llena: no se cobra a quien tendría que esperar demasiado (iteración 7). */
      line?: Pick<StationLine, 'info'>;
      phones: PhoneFingerprint;
      trace?: PaymentTrace;
    },
  ) {}

  async execute(input: CreatePurchaseInput): Promise<Purchase> {
    const { catalog, purchases, gateway, ids, clock, config } = this.deps;
    const station = catalog.findById(input.stationId);
    if (!station) throw new NotFoundError('Estación');
    const offer = findOffer(station, input.offerId);
    if (station.paused && !input.extendsActivationId) {
      throw new DomainError('STATION_PAUSED', 'Esta máquina está en pausa. No te cobramos nada.');
    }

    if (
      config.requireOnlineDevice &&
      deliveryModeOf(station.kind) === 'push' &&
      !this.deps.presence.isOnline(station.id)
    ) {
      throw new DomainError(
        'STATION_OFFLINE',
        'La máquina no está conectada en este momento. No te cobramos nada; intenta en un minuto.',
      );
    }

    if (!input.extendsActivationId && this.deps.line?.info(station.id)?.full) {
      throw new DomainError(
        'LINE_FULL',
        'Ya hay demasiadas personas esperando esta máquina. No te cobramos nada; intenta más tarde.',
      );
    }

    if (input.extendsActivationId) {
      const current = this.deps.activations.findById(input.extendsActivationId);
      if (current?.stationId !== station.id || !current.canExtend()) {
        throw new DomainError('NOT_EXTENDABLE', 'Ese uso ya terminó; compra tiempo nuevo.');
      }
    }

    const now = clock.now();
    if (purchases.countSince(station.id, new Date(now.getTime() - 60_000)) >= config.maxPurchasesPerMinute) {
      throw new TooManyRequestsError('Demasiados cobros en esta máquina. Espera un momento.');
    }

    const phone = input.channel === 'CODI_PUSH' ? MxPhone.parse(input.phone ?? '') : null;
    const phoneKey = phone ? this.deps.phones.of(phone.digits) : null;
    if (
      phoneKey &&
      purchases.countPushToPhoneSince(
        phoneKey,
        new Date(now.getTime() - config.phoneWindowMinutes * 60_000),
      ) >= config.maxPushPerPhone
    ) {
      throw new TooManyRequestsError(
        'Ya enviamos varios cobros a ese celular. Espera unos minutos o paga con el código QR.',
      );
    }
    const id = ids.newId();
    const numRef = ids.numericRef();
    const charge: CodiCharge = {
      amount: offer.price,
      concept: buildConcept(station.name, describeGrant(offer.grant), numRef),
      numRef,
      expiresInSeconds: config.expiresInSeconds,
      metadata: { purchaseId: id, stationId: station.id },
    };

    let providerRef: { codiQrId?: string; transactionId?: string };
    let qrString: string | null = null;
    if (phone) {
      const pn = await gateway.sendPushNotification({ ...charge, phone: phone.digits });
      providerRef = { transactionId: pn.transactionId };
    } else {
      const qr = await gateway.createQr(charge);
      providerRef = { codiQrId: qr.codiQrId };
      qrString = qr.qrString;
    }

    const purchase = Purchase.open({
      id,
      stationId: station.id,
      stationKind: station.kind,
      offerId: offer.id,
      offerLabel: offer.label,
      grant: offer.grant,
      price: offer.price,
      channel: input.channel,
      numRef,
      providerRef,
      qrString,
      phoneMasked: phone?.masked() ?? null,
      phoneKey,
      extendsActivationId: input.extendsActivationId ?? null,
      createdAt: now,
      expiresAt: new Date(now.getTime() + config.expiresInSeconds * 1000),
    });
    purchases.save(purchase);
    this.deps.trace?.record({
      purchaseId: purchase.id,
      at: now,
      step: 'charge_created',
      data: {
        channel: input.channel,
        amountCents: offer.price.cents,
        numRef,
        ...(phone ? { phoneMasked: phone.masked() } : {}),
        ...(input.extendsActivationId ? { extendsActivationId: input.extendsActivationId } : {}),
      },
    });
    return purchase;
  }
}
