import { Money } from '../../domain/money.js';
import type { ActivationRepository, PurchaseRepository, StationCatalog } from '../ports.js';

export interface SalesRow {
  stationId: string;
  name: string;
  /** Compras pagadas completas (incluye recargas de tiempo). */
  sales: number;
  revenue: number;
  revenueText: string;
  /** Pagadas, la máquina falló y nadie lo ha atendido todavía. */
  failed: number;
  /** Fallas ya atendidas por el operador (devolución, entrega a mano…). */
  resolved: number;
  /** Llegó menos dinero del precio: la máquina no se encendió. */
  underpaid: number;
  underpaidAmount: number;
}

export interface SalesReportView {
  from: string;
  to: string;
  rows: SalesRow[];
  total: Omit<SalesRow, 'stationId' | 'name'>;
}

interface Acc {
  sales: number;
  revenue: number;
  failed: number;
  resolved: number;
  underpaid: number;
  short: number;
}

/** Ventas de un periodo por máquina, con lo que requiere atención (fallas y pagos incompletos). */
export class SalesReport {
  constructor(
    private readonly catalog: StationCatalog,
    private readonly purchases: PurchaseRepository,
    private readonly activations: ActivationRepository,
  ) {}

  execute(from: Date, to: Date): SalesReportView {
    const acc = new Map<string, Acc>();
    for (const station of this.catalog.list()) {
      acc.set(station.id, { sales: 0, revenue: 0, failed: 0, resolved: 0, underpaid: 0, short: 0 });
    }
    for (const purchase of this.purchases.listSettledBetween(from, to)) {
      const s = purchase.toSnapshot();
      const row = acc.get(s.stationId) ?? {
        sales: 0,
        revenue: 0,
        failed: 0,
        resolved: 0,
        underpaid: 0,
        short: 0,
      };
      acc.set(s.stationId, row);
      if (s.status === 'UNDERPAID') {
        row.underpaid += 1;
        row.short += s.paidCents;
        continue;
      }
      row.sales += 1;
      row.revenue += s.paidCents;
      const activation = this.activations.findByPurchaseId(s.id);
      if (activation?.status === 'FAILED') {
        if (activation.needsAttention()) row.failed += 1;
        else row.resolved += 1;
      }
    }
    const names = new Map(this.catalog.list().map((st) => [st.id, st.name]));
    const rows = [...acc].map(([stationId, r]) => toRow(stationId, names.get(stationId) ?? stationId, r));
    const total = rows.reduce(
      (t, r) => ({
        sales: t.sales + r.sales,
        cents: t.cents + Math.round(r.revenue * 100),
        failed: t.failed + r.failed,
        resolved: t.resolved + r.resolved,
        underpaid: t.underpaid + r.underpaid,
        short: t.short + Math.round(r.underpaidAmount * 100),
      }),
      { sales: 0, cents: 0, failed: 0, resolved: 0, underpaid: 0, short: 0 },
    );
    const {
      stationId: _id,
      name: _name,
      ...totals
    } = toRow('', '', {
      sales: total.sales,
      revenue: total.cents,
      failed: total.failed,
      resolved: total.resolved,
      underpaid: total.underpaid,
      short: total.short,
    });
    return { from: from.toISOString(), to: to.toISOString(), rows, total: totals };
  }
}

function toRow(stationId: string, name: string, r: Acc): SalesRow {
  const revenue = Money.ofCents(r.revenue);
  return {
    stationId,
    name,
    sales: r.sales,
    revenue: revenue.toPesos(),
    revenueText: revenue.format(),
    failed: r.failed,
    resolved: r.resolved,
    underpaid: r.underpaid,
    underpaidAmount: Money.ofCents(r.short).toPesos(),
  };
}
