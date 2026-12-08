import type { SalesReportView } from '../api';

/**
 * Celdas que una hoja de cálculo ejecutaría como fórmula (=, +, -, @, tab, retorno) se neutralizan con
 * un apóstrofo: el nombre de una máquina lo escribe un operador, pero el CSV lo abre otra persona.
 */
export function csvCell(value: string | number): string {
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const BOM = String.fromCharCode(0xfeff);

/** CSV con BOM (Excel en español lo abre con acentos bien) y una fila de totales. */
export function salesCsv(report: SalesReportView): string {
  const header = [
    'Máquina',
    'Id',
    'Ventas',
    'Ingresos (MXN)',
    'Fallas sin atender',
    'Fallas atendidas',
    'Pagos incompletos',
    'Monto incompleto (MXN)',
  ];
  const rows = report.rows.map((r) => [
    r.name,
    r.stationId,
    r.sales,
    r.revenue.toFixed(2),
    r.failed,
    r.resolved,
    r.underpaid,
    r.underpaidAmount.toFixed(2),
  ]);
  const t = report.total;
  rows.push([
    'Total',
    '',
    t.sales,
    t.revenue.toFixed(2),
    t.failed,
    t.resolved,
    t.underpaid,
    t.underpaidAmount.toFixed(2),
  ]);
  return `${BOM}${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
