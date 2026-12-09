import { type SubmitEvent, useCallback, useEffect, useState } from 'react';
import { api, ApiError, type PreflightReport, type PurchaseView, type StationView } from '../api';
import { AdminGate } from '../components/AdminGate';
import { Layout, Link } from '../components/Layout';
import { Qr } from '../components/Qr';
import { useAdminSession } from '../lib/admin-session';
import { announce } from '../lib/announcer';
import { formText, phoneDigits } from '../lib/format';
import { type Diagnosis, diagnose } from '../lib/test-charge';
import { useEventSource } from '../lib/use-event-source';

const MARK = {
  ok: { mark: '✓', label: 'bien' },
  warn: { mark: '!', label: 'revisar' },
  bad: { mark: '✗', label: 'impide la prueba' },
  info: { mark: 'i', label: 'aviso' },
} as const;

/**
 * Prueba de $1 guiada (iteración 10, ADR 0015): «Prueba las notificaciones del banco antes de la demo».
 * Revisa la configuración, cobra $1 de verdad, cronometra el aviso del banco y, si no llega, dice por qué.
 */
export function TestCharge() {
  return (
    <Layout title="Prueba de $1">
      <AdminGate>
        <Wizard />
      </AdminGate>
    </Layout>
  );
}

function Wizard() {
  const { reject } = useAdminSession();
  const [report, setReport] = useState<PreflightReport | null>(null);
  const [stations, setStations] = useState<StationView[]>([]);
  const [purchase, setPurchase] = useState<PurchaseView | null>(null);

  const check = useCallback(() => {
    api
      .preflight()
      .then(setReport)
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 401) reject();
      });
  }, [reject]);

  useEffect(() => {
    check();
    api
      .stations()
      .then((r) => {
        setStations(r.stations.filter((s) => !s.paused));
      })
      .catch(() => undefined);
  }, [check]);

  // Cuando aparece el encabezado tras cargar, se enfoca si el foco quedó perdido (como en rayos X).
  const loaded = report !== null;
  useEffect(() => {
    if (loaded && document.activeElement === document.body) document.getElementById('test-title')?.focus();
  }, [loaded]);

  return (
    <>
      <section className="card" aria-labelledby="test-title">
        <h1 id="test-title" tabIndex={-1}>
          Prueba de $1
        </h1>
        <p className="lead">
          Antes de la demo: cobra $1 de verdad y comprueba que el aviso del banco llega, se verifica y
          enciende una sola vez. Si algo falla, aquí te decimos qué revisar.
        </p>
      </section>

      <section className="card" aria-labelledby="pre-title">
        <div className="row spread">
          <h2 id="pre-title">1. Antes de cobrar</h2>
          <button
            type="button"
            onClick={() => {
              setReport(null);
              check();
            }}
          >
            Revisar otra vez
          </button>
        </div>
        {report === null ? (
          <p className="muted">Revisando…</p>
        ) : (
          <>
            <ul className="checks">
              {report.checks.map((c) => (
                <li key={c.id} className={c.status}>
                  <span className="dot" aria-hidden="true">
                    {MARK[c.status].mark}
                  </span>
                  <span>
                    <strong>{c.label}</strong>
                    <span className="visually-hidden"> ({MARK[c.status].label})</span>: {c.detail}
                  </span>
                </li>
              ))}
            </ul>
            <p>
              URL del webhook para portal.pey.mx: <code>{report.webhookUrl}</code>{' '}
              <button
                type="button"
                className="link"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(report.webhookUrl)
                    .then(() => {
                      announce('URL del webhook copiada.');
                    })
                    .catch(() => undefined);
                }}
              >
                Copiar
              </button>
            </p>
            {!report.ready && (
              <p className="error-banner">
                Corrige lo marcado con ✗ antes de cobrar: el cobro no podría verificarse.
              </p>
            )}
          </>
        )}
      </section>

      {report?.ready &&
        (purchase ? (
          <Run
            purchase={purchase}
            report={report}
            onUpdate={setPurchase}
            onRestart={() => {
              setPurchase(null);
            }}
          />
        ) : (
          <ChargeForm stations={stations} onCharged={setPurchase} />
        ))}
    </>
  );
}

/** Elegir con qué máquina probar: por defecto la opción más barata de una máquina que pueda cumplir. */
function ChargeForm({
  stations,
  onCharged,
}: {
  stations: StationView[];
  onCharged: (p: PurchaseView) => void;
}) {
  const [channel, setChannel] = useState<'qr' | 'push'>('qr');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const usable = stations
    .filter((s) => s.mode === 'pass' || s.online)
    .map((s) => ({ s, offer: [...s.offers].sort((a, b) => a.price - b.price)[0] }))
    .filter((x): x is { s: StationView; offer: StationView['offers'][number] } => x.offer !== undefined)
    .sort((a, b) => a.offer.price - b.offer.price);

  const onSubmit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const choice = usable.find((u) => u.s.id === formText(data, 'station'));
    if (!choice) return;
    setBusy(true);
    setError(null);
    try {
      const { purchase } = await api.buy({
        stationId: choice.s.id,
        offerId: choice.offer.id,
        channel,
        ...(channel === 'push' ? { phone: phoneDigits(formText(data, 'phone')) } : {}),
      });
      onCharged(purchase);
      announce(`Cobro de ${purchase.amountText} generado. Paga con tu app del banco.`);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'No pudimos generar el cobro.';
      setError(message);
      announce(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" aria-labelledby="charge-title">
      <h2 id="charge-title">2. Cobro de prueba</h2>
      {usable.length === 0 ? (
        <p className="empty">
          No hay máquinas que puedan cumplir. Conecta un celular como máquina o usa un acceso por sesión.
        </p>
      ) : (
        <form onSubmit={(e) => void onSubmit(e)}>
          {error && (
            <p className="error-banner" role="alert">
              {error}
            </p>
          )}
          <fieldset>
            <legend>¿Con qué máquina?</legend>
            <div className="offers">
              {usable.map(({ s, offer }, i) => (
                <div key={s.id} className="offer">
                  <input
                    type="radio"
                    id={`st-${s.id}`}
                    name="station"
                    value={s.id}
                    defaultChecked={i === 0}
                  />
                  <label htmlFor={`st-${s.id}`}>
                    <span className="offer-label">
                      {s.name} · {offer.label}
                    </span>
                    <span className="offer-price">{offer.priceText}</span>
                  </label>
                </div>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>¿Cómo pagas?</legend>
            <div className="segmented">
              <input
                type="radio"
                id="t-qr"
                name="channel"
                checked={channel === 'qr'}
                onChange={() => {
                  setChannel('qr');
                }}
              />
              <label htmlFor="t-qr">Escanear QR</label>
              <input
                type="radio"
                id="t-push"
                name="channel"
                checked={channel === 'push'}
                onChange={() => {
                  setChannel('push');
                }}
              />
              <label htmlFor="t-push">Notificación a mi celular</label>
            </div>
          </fieldset>
          {channel === 'push' && (
            <div className="field">
              <label htmlFor="t-phone">Tu celular con la app del banco</label>
              <input
                id="t-phone"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                required
              />
            </div>
          )}
          <button className="primary big-button" type="submit" disabled={busy}>
            {busy ? 'Generando cobro…' : 'Generar el cobro de prueba'}
          </button>
        </form>
      )}
    </section>
  );
}

function Run({
  purchase,
  report,
  onUpdate,
  onRestart,
}: {
  purchase: PurchaseView;
  report: PreflightReport;
  onUpdate: (p: PurchaseView) => void;
  onRestart: () => void;
}) {
  // Inicializadores perezosos: el momento del cobro se fija una vez, al montar.
  const [since] = useState(() => new Date().toISOString());
  const [startedAt] = useState(() => Date.now());
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<{ diagnosis: Diagnosis; latencyMs: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const paid = purchase.status !== 'AWAITING_PAYMENT';

  useEffect(() => {
    if (result) return;
    const id = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [result, startedAt]);

  const evaluate = useCallback(async () => {
    const [current, trace, diagnostics] = await Promise.all([
      api.purchase(purchase.id),
      api.trace(purchase.id).catch(() => null),
      api.paymentDiagnostics(),
    ]);
    onUpdate(current);
    const diagnosis = diagnose({
      purchase: current,
      trace,
      rejected: diagnostics.rejected,
      since,
      webhookUrl: report.webhookUrl,
    });
    if (diagnosis.tone !== 'wait') setResult({ diagnosis, latencyMs: trace?.summary.bankToServerMs ?? null });
    else setResult(null);
    announce(`${diagnosis.title}. ${diagnosis.detail}`);
    return diagnosis;
  }, [purchase.id, report.webhookUrl, onUpdate, since]);

  // Llegó el aviso (por el stream del recibo): se evalúa solo, una vez.
  useEventSource(api.purchaseStreamUrl(purchase.id), {
    purchase: (data) => {
      const next = data as PurchaseView;
      onUpdate(next);
      if (next.status !== 'AWAITING_PAYMENT' && !result) void evaluate();
    },
  });

  const [waitNote, setWaitNote] = useState<Diagnosis | null>(null);
  const stuck = async () => {
    setBusy(true);
    try {
      // Prende le pregunta a Pey directamente: si Pey ya lo tiene, el webhook es lo que falla.
      await api.reconcile();
      const d = await evaluate();
      setWaitNote(d.tone === 'wait' ? d : null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" aria-labelledby="run-title">
      <h2 id="run-title">3. Paga y espera el aviso</h2>
      {!paid && (
        <div className="request">
          {purchase.qrString ? (
            <Qr value={purchase.qrString} label={`Código QR CoDi de prueba por ${purchase.amountText}`} />
          ) : (
            <p className="big">📲 Acepta el cobro en tu app del banco ({purchase.phoneMasked})</p>
          )}
          <p className="amount big">{purchase.amountText}</p>
          <p>
            Esperando el aviso del banco… <strong>{elapsed} s</strong>
          </p>
          {report.mode === 'simulator' && (
            <button
              type="button"
              className="simulate"
              onClick={() => {
                void api.simulatePayment(purchase.id);
              }}
            >
              Simular pago del banco (demo)
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => void stuck()}>
            {busy ? 'Preguntando a Pey…' : 'Ya pagué y no pasa nada'}
          </button>
          {waitNote && (
            <p className="line-notice">
              <strong>{waitNote.title}.</strong> {waitNote.detail}
            </p>
          )}
        </div>
      )}

      {result && (
        <div className={`test-result ${result.diagnosis.tone === 'ok' ? 'good' : 'bad'}`}>
          <p className="big">
            <span aria-hidden="true">{result.diagnosis.tone === 'ok' ? '✅ ' : '⚠️ '}</span>
            {result.diagnosis.title}
          </p>
          <p>{result.diagnosis.detail}</p>
          {result.latencyMs !== null && (
            <p>
              El aviso llegó ≈{(result.latencyMs / 1000).toFixed(1)} s después del pago (relojes de Pey y del
              servidor).
            </p>
          )}
        </div>
      )}
      {paid && (
        <p>
          <Link to={`/operador/rayos-x/${purchase.id}`}>Ver los rayos X de este pago</Link> ·{' '}
          <button type="button" className="link" onClick={onRestart}>
            Hacer otra prueba
          </button>
        </p>
      )}
    </section>
  );
}
