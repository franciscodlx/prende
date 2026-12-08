import { useEffect, useState } from 'react';
import { api, ApiError, type SalesReportView } from '../api';
import { useAdminSession } from '../lib/admin-session';
import { salesCsv } from '../lib/csv';
import { dayRange, todayLocal } from '../lib/day';

/** Ventas del día por máquina, con lo que requiere atención, y descarga en CSV. */
export function SalesToday({ refreshKey }: { refreshKey: number }) {
  const { reject } = useAdminSession();
  const [day, setDay] = useState(todayLocal);
  const [report, setReport] = useState<SalesReportView | null>(null);

  useEffect(() => {
    const { from, to } = dayRange(day);
    api
      .sales(from, to)
      .then(setReport)
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 401) reject();
      });
  }, [day, refreshKey, reject]);

  const download = () => {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([salesCsv(report)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `prende-ventas-${day}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sold =
    report?.rows.filter((r) => r.sales > 0 || r.failed > 0 || r.resolved > 0 || r.underpaid > 0) ?? [];

  return (
    <section className="card" aria-labelledby="sales-title">
      <div className="row spread">
        <h2 id="sales-title">Ventas</h2>
        <div className="field inline">
          <label htmlFor="sales-day">Día</label>
          <input
            id="sales-day"
            type="date"
            value={day}
            max={todayLocal()}
            onChange={(e) => {
              if (e.target.value) setDay(e.target.value);
            }}
          />
        </div>
      </div>
      {report === null ? (
        <p className="muted">Cargando…</p>
      ) : (
        <>
          <p className="big">
            <strong>{report.total.revenueText}</strong> en {report.total.sales}{' '}
            {report.total.sales === 1 ? 'venta' : 'ventas'}
          </p>
          {(report.total.failed > 0 || report.total.underpaid > 0) && (
            <p className="error-banner">
              Pendientes: {report.total.failed} con falla de la máquina sin atender y {report.total.underpaid}{' '}
              con pago incompleto. Esas personas pagaron y no recibieron todo.
            </p>
          )}
          {sold.length === 0 ? (
            <p className="empty">Sin ventas ese día.</p>
          ) : (
            // Con 6 columnas no cabe en un celular: se desplaza dentro de su caja, no estira la página.
            <div className="table-scroll" tabIndex={0} role="region" aria-label="Tabla de ventas por máquina">
              <table className="items">
                <caption className="visually-hidden">Ventas por máquina</caption>
                <thead>
                  <tr>
                    <th scope="col">Máquina</th>
                    <th scope="col">Ventas</th>
                    <th scope="col">Ingresos</th>
                    <th scope="col">Fallas sin atender</th>
                    <th scope="col">Atendidas</th>
                    <th scope="col">Incompletos</th>
                  </tr>
                </thead>
                <tbody>
                  {sold.map((r) => (
                    <tr key={r.stationId}>
                      <th scope="row">{r.name}</th>
                      <td>{r.sales}</td>
                      <td>{r.revenueText}</td>
                      <td>{r.failed}</td>
                      <td>{r.resolved}</td>
                      <td>{r.underpaid}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <button type="button" onClick={download}>
            Descargar CSV del día
          </button>
        </>
      )}
    </section>
  );
}
