import { Money } from '../../domain/money.js';
import type { Purchase } from '../../domain/purchase.js';
import { NotFoundError } from '../errors.js';
import type { PaymentTrace, PurchaseRepository, StationCatalog, TraceEntry } from '../ports.js';

/** Qué garantía actuó en cada paso (ADR 0002/0003): lo que el jurado quiere ver. */
export type Barrier =
  | 'Firma del webhook'
  | 'Bandeja de entrada'
  | 'Confirmación con Pey'
  | 'Libro de cargos'
  | 'Una activación por compra'
  | 'Bandeja de salida'
  | 'Confirmación de la máquina'
  | 'Conciliación';

export interface TraceLine {
  at: string;
  title: string;
  detail: string;
  barrier: Barrier | null;
  /** ok: avanzó · blocked: una barrera detuvo algo repetido · bad: algo salió mal · info. */
  tone: 'ok' | 'blocked' | 'bad' | 'info';
}

export interface TraceView {
  purchase: {
    id: string;
    numRef: string;
    stationName: string;
    offerLabel: string;
    amountText: string;
    status: string;
  };
  summary: {
    /** Avisos del banco que llegaron (incluidos los repetidos). */
    deliveries: number;
    /** Los que una barrera detuvo. */
    blocked: number;
    /** Órdenes que salieron hacia la máquina. */
    commands: number;
    /** Veces que la máquina confirmó haber encendido. */
    starts: number;
    /**
     * Del pago en el banco (paidAt que reporta Pey) a que el aviso llegó a Prende. Aproximado: son dos
     * relojes distintos. null si no hubo aviso aceptado.
     */
    bankToServerMs: number | null;
  };
  lines: TraceLine[];
}

const short = (id: unknown) => (typeof id === 'string' ? id.slice(0, 12) : '');
const pesos = (cents: unknown) => (typeof cents === 'number' ? Money.ofCents(cents).format() : '');
const clockMx = new Intl.DateTimeFormat('es-MX', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/Mexico_City',
});
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

/**
 * Rayos X de una compra (iteración 9, ADR 0014): del cobro a lo que hizo la máquina, con cada aviso
 * del banco, los repetidos que se descartaron y qué barrera actuó. Solo para el operador.
 */
export class GetPaymentTrace {
  constructor(
    private readonly deps: {
      purchases: PurchaseRepository;
      catalog: StationCatalog;
      trace: PaymentTrace;
    },
  ) {}

  /** Por id de compra o por la referencia numérica que trae la persona en su recibo. */
  execute(idOrRef: string): TraceView {
    const purchase = /^\d{1,12}$/.test(idOrRef)
      ? this.deps.purchases.findByNumRef(idOrRef)
      : this.deps.purchases.findById(idOrRef);
    if (!purchase) throw new NotFoundError('Compra');
    const entries = this.deps.trace.list(purchase.id);
    const lines = entries.flatMap((e, i) => describe(e, entries.slice(0, i)));
    const count = (step: string) => entries.filter((e) => e.step === step).length;
    return {
      purchase: header(purchase, this.deps.catalog.findById(purchase.stationId)?.name),
      summary: {
        deliveries: count('webhook_received') + count('webhook_duplicate') + count('webhook_unconfirmed'),
        blocked: lines.filter((l) => l.tone === 'blocked').length,
        commands: count('CommandIssued'),
        starts: count('ActivationStarted'),
        bankToServerMs: latency(purchase, entries),
      },
      lines,
    };
  }
}

function latency(p: Purchase, entries: TraceEntry[]): number | null {
  const paidAt = p.toSnapshot().paidAt;
  const received = entries.find((e) => e.step === 'webhook_received');
  if (!paidAt || !received) return null;
  return Math.max(0, received.at.getTime() - Date.parse(paidAt));
}

function header(p: Purchase, stationName = p.stationId): TraceView['purchase'] {
  const s = p.toSnapshot();
  return {
    id: s.id,
    numRef: s.numRef,
    stationName,
    offerLabel: s.offerLabel,
    amountText: p.price.format(),
    status: s.status,
  };
}

function describe(e: TraceEntry, before: TraceEntry[]): TraceLine[] {
  const at = e.at.toISOString();
  const d = e.data;
  const line = (title: string, detail: string, barrier: Barrier | null, tone: TraceLine['tone']) => ({
    at,
    title,
    detail,
    barrier,
    tone,
  });
  switch (e.step) {
    case 'charge_created':
      return [
        line(
          'Cobro CoDi generado',
          d['channel'] === 'CODI_PUSH'
            ? `Notificación a ${text(d['phoneMasked'])} por ${pesos(d['amountCents'])} · referencia ${text(d['numRef'])}`
            : `Código QR por ${pesos(d['amountCents'])} · referencia ${text(d['numRef'])}`,
          null,
          'info',
        ),
      ];
    case 'webhook_received':
      return [
        line(
          'Llegó el aviso del banco',
          `Entrega ${short(d['deliveryId'])}: firma válida sobre el cuerpo exacto; aún no se había visto.`,
          'Firma del webhook',
          'ok',
        ),
        ...(d['confirmedWithProvider']
          ? [
              line(
                'Pey confirmó el cargo',
                `GET /transaction ${short(d['transactionId'])}: PAID por ${pesos(d['amountCents'])}. No se confía solo en el aviso.`,
                'Confirmación con Pey' as const,
                'ok' as const,
              ),
            ]
          : []),
      ];
    case 'webhook_duplicate':
      return [
        line(
          'Aviso repetido descartado',
          `Entrega ${short(d['deliveryId'])} ya registrada: no se hizo nada (el banco reintenta si no oye respuesta).`,
          'Bandeja de entrada',
          'blocked',
        ),
      ];
    case 'webhook_unconfirmed':
      return [
        line(
          'Aviso sin confirmar',
          `Pey aún no da el cargo como pagado (${text(d['status'])}): no se encendió nada y se pidió reintento.`,
          'Confirmación con Pey',
          'blocked',
        ),
      ];
    case 'ledger_duplicate':
      return [
        line(
          'Cargo ya aplicado',
          `Otro aviso (${short(d['deliveryId'])}) con el mismo cargo: el libro de cargos lo detuvo.`,
          'Libro de cargos',
          'blocked',
        ),
      ];
    case 'reconciled':
      return [
        d['outcome'] === 'applied'
          ? line(
              'Conciliación: Prende preguntó a Pey',
              'El aviso del banco no llegó a tiempo; Pey confirmó el pago y se aplicó.',
              'Conciliación',
              'ok',
            )
          : line(
              'Conciliación: ya estaba aplicado',
              'Pey confirmó un cargo que el aviso del banco ya había aplicado: no se repitió nada.',
              'Libro de cargos',
              'blocked',
            ),
      ];
    case 'PaymentConfirmed':
      return [
        line(
          'Pago aplicado',
          `${pesos(d['amount'])} registrado una sola vez (cargo ${short(d['transactionId'])}).`,
          'Libro de cargos',
          'ok',
        ),
      ];
    case 'PaymentShort':
      return [
        line(
          'Pago incompleto',
          `Llegó ${pesos(d['amount'])} de ${pesos(d['expected'])}: no se enciende nada; lo atiende el operador.`,
          null,
          'bad',
        ),
      ];
    case 'ExtraPaymentReceived':
      return [
        line(
          'Cargo adicional',
          `${pesos(d['amount'])} sobre una compra ya pagada: no enciende otra vez; queda para el operador.`,
          'Libro de cargos',
          'bad',
        ),
      ];
    case 'ActivationQueued':
      return before.some((b) => b.step === 'ActivationWaiting')
        ? [line('Le tocó', 'La máquina quedó libre: sale de la fila.', null, 'ok')]
        : [
            line(
              'Activación creada',
              'Una sola por compra: la base de datos rechaza una segunda.',
              'Una activación por compra',
              'ok',
            ),
          ];
    case 'ActivationWaiting':
      return [
        line('En la fila', 'La máquina estaba ocupada: la orden no sale hasta que se libere.', null, 'info'),
      ];
    case 'CommandIssued':
      return [
        line(
          'Orden en la bandeja de salida',
          `Orden ${short(d['commandId'])}: se entrega por SSE hasta que la máquina la confirme.`,
          'Bandeja de salida',
          'ok',
        ),
      ];
    case 'ActivationStarted':
      return [
        line(
          'La máquina confirmó y encendió',
          typeof d['endsAt'] === 'string'
            ? `El tiempo cuenta desde ahora (no desde el pago); termina a las ${clockMx.format(new Date(d['endsAt']))}.`
            : 'La máquina ejecuta cada orden una sola vez (deduplica por id).',
          'Confirmación de la máquina',
          'ok',
        ),
      ];
    case 'ActivationExtended':
      return [line('Recarga de tiempo', `+${text(d['addedMinutes'])} minutos sin apagar.`, null, 'ok')];
    case 'ActivationCompleted':
      return [line('¡Listo!', 'La máquina reportó que terminó.', null, 'ok')];
    case 'ActivationFailed':
      return [line('La máquina reportó una falla', text(d['reason']), null, 'bad')];
    case 'PassIssued':
      return [line('Código de acceso emitido', `${text(d['remaining'])} entrada(s).`, null, 'ok')];
    case 'PassRedeemed':
      return [line('Entrada usada', `Quedan ${text(d['remaining'])}.`, null, 'ok')];
    case 'PhotoAttached':
      return [line('Tira de fotos recibida', 'Se borra sola en 24 horas.', null, 'ok')];
    case 'ActivationRetried':
      return [
        line(
          `Reintento ${text(d['attempt'])} del operador`,
          'Orden nueva, sin cobrar otra vez.',
          null,
          'info',
        ),
      ];
    case 'ActivationResolved':
      return [line('Atendida por el operador', text(d['note']), null, 'info')];
    default:
      return [];
  }
}
