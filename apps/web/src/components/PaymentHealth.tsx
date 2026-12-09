import { useCallback, useEffect, useState } from 'react';
import { api, type PaymentDiagnostics } from '../api';
import { announce } from '../lib/announcer';
import { Link } from './Layout';
import { formatTime } from '../lib/format';

const OUTCOME_LABEL: Record<string, string> = {
  applied: '✓ aplicado',
  duplicate: '↺ duplicado (ignorado)',
  ignored: '· otro evento',
  unmatched: '? no es nuestro',
  short: '⚠ pago incompleto',
  extra: '⚠ cargo extra (revisar)',
  unconfirmed: '… Pey aún no lo confirma',
};

const EVENT_LABEL: Record<string, string> = {
  'codi.qr.payment_received': 'Pago por QR',
  'codi.pn.payment_received': 'Pago por celular',
  'bank.account.updated': 'Cuenta bancaria',
};

/**
 * «Prueba las notificaciones del banco antes de la demo»: muestra las últimas entregas del
 * webhook de Pey con su resultado y permite conciliar a mano (ADR 0005).
 */
export function PaymentHealth({ refreshKey }: { refreshKey: number }) {
  const [data, setData] = useState<PaymentDiagnostics | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .paymentDiagnostics()
      .then(setData)
      .catch(() => {
        setData(null);
      });
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const reconcile = async () => {
    setBusy(true);
    try {
      const r = await api.reconcile();
      announce(
        r.applied > 0
          ? `Conciliación: se aplicaron ${r.applied} pagos que no habían llegado por webhook.`
          : `Conciliación: ${r.checked} compras revisadas, nada pendiente.`,
      );
      load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" aria-labelledby="health-title">
      <div className="row spread">
        <h2 id="health-title">Notificaciones del banco</h2>
        {data && <span className="badge">{data.mode === 'live' ? 'Pey en vivo' : 'Simulador'}</span>}
      </div>
      <p>
        <Link to="/operador/prueba">Hacer la prueba de $1 guiada</Link>: revisa la configuración, cobra $1 y
        te dice qué falla si el aviso no llega.
      </p>
      {data === null ? (
        <p className="muted">Cargando…</p>
      ) : data.deliveries.length === 0 ? (
        <p className="empty">
          Aún no llega ningún webhook. Compra algo de $1 en un kiosco para probar antes de la demo.
        </p>
      ) : (
        <table className="items">
          <caption className="visually-hidden">Últimas entregas del webhook de Pey</caption>
          <thead>
            <tr>
              <th scope="col">Hora</th>
              <th scope="col">Evento</th>
              <th scope="col">Resultado</th>
            </tr>
          </thead>
          <tbody>
            {data.deliveries.map((d) => (
              <tr key={d.deliveryId}>
                <td>{formatTime(d.receivedAt)}</td>
                <th scope="row">{EVENT_LABEL[d.eventType] ?? d.eventType}</th>
                <td>{OUTCOME_LABEL[d.outcome] ?? d.outcome}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="row">
        <button type="button" disabled={busy} onClick={() => void reconcile()}>
          {busy ? 'Consultando a Pey…' : 'Conciliar ahora'}
        </button>
        {data?.lastReconcile && (
          <span className="muted">
            Última conciliación {formatTime(data.lastReconcile.at)}: {data.lastReconcile.checked} revisados,{' '}
            {data.lastReconcile.applied} aplicados
            {data.lastReconcile.failed > 0 ? `, ${data.lastReconcile.failed} con error` : ''}.
          </span>
        )}
      </div>
    </section>
  );
}
