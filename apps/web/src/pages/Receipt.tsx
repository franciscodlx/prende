import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type PurchaseView, type ServerInfo, type StationView } from '../api';
import { LivePill, TimeLeft } from '../components/bits';
import { Countdown } from '../components/Countdown';
import { Layout } from '../components/Layout';
import { Qr } from '../components/Qr';
import { announce } from '../lib/announcer';
import { KIND, purchaseSentence } from '../lib/format';
import { navigate } from '../lib/router';
import { canSpeak, speak } from '../lib/speech';
import { useEventSource } from '../lib/use-event-source';

type Step = { label: string; done: boolean };

function steps(p: PurchaseView): Step[] {
  const a = p.activation;
  const started = a !== null && a.status !== 'QUEUED';
  const finished = a?.status === 'DONE' || a?.status === 'FAILED';
  return [
    { label: `Pago de ${p.amountText} confirmado por el banco`, done: p.status === 'PAID' },
    { label: 'Máquina avisada', done: a !== null },
    { label: a?.kind === 'session' ? 'Código de acceso activo' : 'Máquina encendida', done: started },
    { label: a?.status === 'FAILED' ? 'La máquina reportó un problema' : 'Listo', done: finished },
  ];
}

/** Recibo privado en vivo: del QR al «¡listo!» sin recargar, con voz y anuncios para lector de pantalla. */
export function Receipt({ id, info }: { id: string; info: ServerInfo | null }) {
  const [p, setP] = useState<PurchaseView | null>(null);
  const [missing, setMissing] = useState(false);
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [expiredLocally, setExpiredLocally] = useState(false);
  const lastSentence = useRef<string | null>(null);

  useEffect(() => {
    api
      .purchase(id)
      .then(setP)
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) setMissing(true);
      });
  }, [id]);

  useEventSource(
    missing ? null : api.purchaseStreamUrl(id),
    {
      purchase: (data) => {
        setP(data as PurchaseView);
      },
    },
    setLive,
  );

  // Anuncia solo los cambios de estado (no cada segundo del reloj).
  const status = p ? `${p.status}:${p.activation?.status ?? '-'}` : null;
  useEffect(() => {
    if (!p || !status) return;
    if (lastSentence.current !== null && lastSentence.current !== status) announce(purchaseSentence(p));
    lastSentence.current = status;
  }, [status, p]);

  const onExpire = useCallback(() => {
    setExpiredLocally(true);
  }, []);

  if (missing) {
    return (
      <Layout title="Recibo no encontrado" kiosk>
        <section className="card narrow">
          <h1 tabIndex={-1}>No encontramos este recibo</h1>
        </section>
      </Layout>
    );
  }
  if (!p) {
    return (
      <Layout title="Recibo" kiosk>
        <p className="muted">Cargando…</p>
      </Layout>
    );
  }

  const a = p.activation;
  const awaiting = p.status === 'AWAITING_PAYMENT';
  const expired = awaiting && (p.expired || expiredLocally);
  const heading =
    p.status === 'UNDERPAID'
      ? 'Pago incompleto'
      : awaiting
        ? expired
          ? 'El cobro venció'
          : 'Paga para encender'
        : a?.status === 'DONE'
          ? '¡Listo!'
          : a?.status === 'FAILED'
            ? 'Algo falló en la máquina'
            : '¡Se prendió!';
  const tone = a?.status === 'FAILED' || p.status === 'UNDERPAID' ? 'bad' : awaiting ? 'wait' : 'good';

  const simulate = async () => {
    setBusy(true);
    try {
      await api.simulatePayment(p.id);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Layout title={heading} kiosk>
      <section className={`card status ${tone}`} aria-labelledby="receipt-title">
        <div className="row spread">
          <p className="eyebrow">
            <span aria-hidden="true">{KIND[p.station.kind].emoji} </span>
            {p.station.name} · {p.offerLabel}
          </p>
          <LivePill on={live} onText="En vivo" offText="Reconectando…" />
        </div>
        <h1 id="receipt-title" tabIndex={-1}>
          {heading}
        </h1>
        <p className="lead">{purchaseSentence(p)}</p>
        {canSpeak() && (
          <button
            type="button"
            className="link"
            onClick={() => {
              speak(purchaseSentence(p));
            }}
          >
            🔊 Leer en voz alta
          </button>
        )}

        {awaiting && !expired && (
          <div className="request">
            {p.qrString ? (
              <Qr value={p.qrString} label={`Código QR CoDi para pagar ${p.amountText}`} />
            ) : (
              <p className="big">📲 Revisa la app de tu banco en {p.phoneMasked}</p>
            )}
            <p className="amount big">{p.amountText}</p>
            <Countdown until={p.expiresAt} onExpire={onExpire} />
            {info?.mode === 'simulator' && (
              <button type="button" className="simulate" disabled={busy} onClick={() => void simulate()}>
                {busy ? 'El banco está confirmando…' : 'Simular pago del banco (demo)'}
              </button>
            )}
          </div>
        )}
        {expired && (
          <button
            type="button"
            className="primary"
            onClick={() => {
              navigate(`/k/${p.station.id}`);
            }}
          >
            Generar un cobro nuevo
          </button>
        )}

        {a?.kind === 'session' && a.status === 'RUNNING' && a.accessCode && (
          <div className="access">
            <p className="eyebrow">Tu código de acceso</p>
            <p className="code" aria-label={`Código ${a.accessCode.split('').join(' ')}`}>
              {a.accessCode}
            </p>
            <p>
              Tecléalo en la entrada. Te quedan <strong>{a.remaining}</strong> de {a.grantText}.
            </p>
          </div>
        )}

        {a?.kind === 'time' && a.status === 'RUNNING' && a.endsAt && <TimeLeft endsAt={a.endsAt} />}
      </section>

      {!awaiting && p.status === 'PAID' && (
        <section className="card" aria-labelledby="steps-title">
          <h2 id="steps-title">Qué pasó con tu pago</h2>
          <ol className="timeline">
            {steps(p).map((s, i) => (
              <li key={s.label} className={s.done ? 'done' : ''}>
                <span className="dot" aria-hidden="true">
                  {s.done ? '✓' : i + 1}
                </span>
                <span>
                  {s.label}
                  <span className="visually-hidden">{s.done ? ' (hecho)' : ' (pendiente)'}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {a?.canExtend && <TopUp stationId={p.station.id} activationId={a.id} />}

      <p className="muted small">Referencia {p.numRef}. Guarda este enlace: es tu recibo.</p>
    </Layout>
  );
}

/** Recargar tiempo mientras corre: cada opción genera un cobro que extiende ESTE uso. */
function TopUp({ stationId, activationId }: { stationId: string; activationId: string }) {
  const [station, setStation] = useState<StationView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .station(stationId)
      .then(setStation)
      .catch(() => {
        setStation(null);
      });
  }, [stationId]);
  if (!station) return null;

  const buy = async (offerId: string) => {
    setError(null);
    try {
      const { purchase } = await api.buy({
        stationId,
        offerId,
        channel: 'qr',
        extendsActivationId: activationId,
      });
      navigate(`/r/${purchase.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'No pudimos generar la recarga.');
    }
  };

  return (
    <section className="card" aria-labelledby="topup-title">
      <h2 id="topup-title">¿Necesitas más tiempo?</h2>
      <p className="muted">Se suma a tu uso actual sin apagar la máquina.</p>
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      <div className="choices">
        {station.offers.map((o) => (
          <button key={o.id} type="button" onClick={() => void buy(o.id)}>
            Agregar {o.grantText} · {o.priceText}
          </button>
        ))}
      </div>
    </section>
  );
}
