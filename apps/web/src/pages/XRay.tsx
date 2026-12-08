import { type SubmitEvent, useCallback, useEffect, useState } from 'react';
import { api, ApiError, type TraceView } from '../api';
import { AdminGate } from '../components/AdminGate';
import { LivePill } from '../components/bits';
import { Layout, Link } from '../components/Layout';
import { useAdminSession } from '../lib/admin-session';
import { formText } from '../lib/format';
import { navigate } from '../lib/router';
import { useEventSource } from '../lib/use-event-source';

const clock = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

const TONE_MARK: Record<TraceView['lines'][number]['tone'], { mark: string; label: string }> = {
  ok: { mark: '✓', label: 'avanzó' },
  blocked: { mark: '⛨', label: 'detenido por una barrera' },
  bad: { mark: '!', label: 'problema' },
  info: { mark: '•', label: 'aviso' },
};

/**
 * Rayos X de un pago (iteración 9, ADR 0014): lo que Prende hizo por dentro con una compra, paso a
 * paso, y qué barrera detuvo cada intento de repetir algo. Para el operador y para la demo.
 */
export function XRay({ reference }: { reference: string }) {
  return (
    <Layout title="Rayos X de un pago">
      <AdminGate>
        <Trace reference={reference} />
      </AdminGate>
    </Layout>
  );
}

function Trace({ reference }: { reference: string }) {
  const { reject } = useAdminSession();
  const [view, setView] = useState<TraceView | null>(null);
  const [missing, setMissing] = useState(false);
  const [live, setLive] = useState(false);

  const load = useCallback(() => {
    api
      .trace(reference)
      .then((v) => {
        setView(v);
        setMissing(false);
      })
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 401) reject();
        if (e instanceof ApiError && e.status === 404) setMissing(true);
      });
  }, [reference, reject]);

  useEffect(() => {
    load();
    // Los avisos repetidos del banco no son hechos del dominio (no llegan por el stream): se consulta
    // también cada 5 s mientras la pantalla está abierta.
    const id = setInterval(load, 5000);
    return () => {
      clearInterval(id);
    };
  }, [load]);

  // navigate() enfoca el h1 en el siguiente cuadro, pero aquí los datos llegan después: cuando
  // aparece el encabezado, se enfoca si el foco quedó perdido en <body> (lector de pantalla, teclado).
  const loadedId = view?.purchase.id;
  useEffect(() => {
    if ((loadedId || missing) && document.activeElement === document.body) {
      document.getElementById('xray-title')?.focus();
    }
  }, [loadedId, missing]);

  useEventSource(
    view ? api.operatorStreamUrl() : null,
    {
      domain: (data) => {
        if ((data as { purchaseId?: string }).purchaseId === view?.purchase.id) load();
      },
    },
    setLive,
  );

  if (missing) {
    return (
      <section className="card narrow" aria-labelledby="xray-title">
        <h1 id="xray-title" tabIndex={-1}>
          No encontramos esa compra
        </h1>
        <p>Revisa la referencia del recibo (solo números) e intenta otra vez.</p>
        <Search />
        <Link to="/operador">Volver al operador</Link>
      </section>
    );
  }
  if (!view) return <p className="muted">Cargando…</p>;

  const { purchase: p, summary: s } = view;
  return (
    <>
      <section className="card" aria-labelledby="xray-title">
        <div className="row spread">
          <p className="eyebrow">
            {p.stationName} · {p.offerLabel} · {p.amountText}
          </p>
          <LivePill on={live} onText="En vivo" offText="Reconectando…" />
        </div>
        <h1 id="xray-title" tabIndex={-1}>
          Rayos X · Referencia {p.numRef}
        </h1>
        <ul className="xray-summary" aria-label="Resumen">
          <li>
            <strong>{s.deliveries}</strong> {s.deliveries === 1 ? 'aviso del banco' : 'avisos del banco'}
          </li>
          <li>
            <strong>{s.blocked}</strong> {s.blocked === 1 ? 'repetición detenida' : 'repeticiones detenidas'}
          </li>
          <li>
            <strong>{s.commands}</strong> {s.commands === 1 ? 'orden a la máquina' : 'órdenes a la máquina'}
          </li>
          <li>
            <strong>{s.starts}</strong> {s.starts === 1 ? 'encendido' : 'encendidos'}
          </li>
        </ul>
        <p className="lead">
          {s.blocked > 0
            ? `El banco avisó ${s.deliveries} veces y Prende cumplió una sola: ${s.blocked} repetición(es) se detuvieron antes de tocar la máquina.`
            : 'Cada paso, del cobro a la máquina. Las barreras contra cumplir dos veces se marcan con ⛨.'}
        </p>
      </section>

      <section className="card" aria-labelledby="steps-title">
        <h2 id="steps-title">Paso a paso</h2>
        <ol className="timeline xray">
          {view.lines.map((l, i) => (
            <li key={`${l.at}-${String(i)}`} className={l.tone}>
              <span className="dot" aria-hidden="true">
                {TONE_MARK[l.tone].mark}
              </span>
              <span>
                <span className="xray-head">
                  <time dateTime={l.at}>{clock.format(new Date(l.at))}</time>
                  <strong>{l.title}</strong>
                  <span className="visually-hidden"> ({TONE_MARK[l.tone].label})</span>
                </span>
                <span className="xray-detail">{l.detail}</span>
                {l.barrier && <span className="barrier">Barrera: {l.barrier}</span>}
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section className="card" aria-labelledby="other-title">
        <h2 id="other-title">Otro pago</h2>
        <Search />
        <p>
          <Link to={`/r/${p.id}`}>Ver el recibo de la persona</Link> ·{' '}
          <Link to="/operador">Volver al operador</Link>
        </p>
      </section>
    </>
  );
}

/** Buscar por la referencia que la persona trae en su recibo. */
export function Search() {
  const onSubmit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const ref = formText(new FormData(e.currentTarget), 'ref').replace(/\D/g, '');
    if (ref) navigate(`/operador/rayos-x/${ref}`);
  };
  return (
    <form className="inline-form" onSubmit={onSubmit} role="search" aria-label="Rayos X de un pago">
      <div className="field">
        <label htmlFor="xray-ref">Referencia del recibo</label>
        <input id="xray-ref" name="ref" inputMode="numeric" autoComplete="off" required pattern="[\d\s]+" />
      </div>
      <button type="submit">Ver rayos X</button>
    </form>
  );
}
