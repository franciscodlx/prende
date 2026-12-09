import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type PurchaseView, type ServerInfo, type StationView } from '../api';
import { LivePill, TimeLeft } from '../components/bits';
import { Countdown } from '../components/Countdown';
import { Layout } from '../components/Layout';
import { Qr } from '../components/Qr';
import { announce } from '../lib/announcer';
import { formatTime, KIND, purchaseSentence } from '../lib/format';
import { buzz } from '../lib/phone';
import { passQrValue } from '../lib/pass';
import { navigate } from '../lib/router';
import { canSpeak, speak } from '../lib/speech';
import { useEventSource } from '../lib/use-event-source';

type Step = { label: string; done: boolean };

function steps(p: PurchaseView): Step[] {
  const a = p.activation;
  const started = a !== null && a.status !== 'QUEUED' && a.status !== 'WAITING';
  const finished = a?.status === 'DONE' || a?.status === 'FAILED';
  return [
    { label: `Pago de ${p.amountText} confirmado por el banco`, done: p.status === 'PAID' },
    a?.status === 'WAITING'
      ? { label: `Esperando tu turno: lugar ${a.line?.position ?? '—'} en la fila`, done: false }
      : { label: 'Máquina avisada', done: a !== null },
    { label: a?.kind === 'session' ? 'Código de acceso activo' : 'Máquina encendida', done: started },
    { label: a?.status === 'FAILED' ? 'La máquina reportó un problema' : 'Listo', done: finished },
    ...(a?.resolution ? [{ label: `Atendido por el encargado: ${a.resolution.note}`, done: true }] : []),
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

  // En fila, el lugar cambia por compras de OTRAS personas (que no llegan por este stream): se
  // consulta cada 15 s mientras se espera.
  const waiting = p?.activation?.status === 'WAITING';
  // En cola, «la máquina no responde» llega por el paso del tiempo (ADR 0016): también se consulta.
  const polling = waiting || p?.activation?.status === 'QUEUED';
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => {
      void api
        .purchase(id)
        .then(setP)
        .catch(() => undefined);
    }, 15_000);
    return () => {
      clearInterval(t);
    };
  }, [polling, id]);

  // ¡Te toca! Salir de la fila se dice, se oye y se siente (vibración), por si la persona se alejó.
  const [turn, setTurn] = useState(false);
  const wasWaiting = useRef(false);
  useEffect(() => {
    if (wasWaiting.current && !waiting && p?.activation?.status === 'QUEUED') {
      setTurn(true);
      speak('¡Te toca! Tu máquina se está encendiendo.');
      buzz([300, 100, 300, 100, 300]);
    }
    wasWaiting.current = waiting;
  }, [waiting, p?.activation?.status]);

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
            ? a.resolution
              ? 'Te atendimos'
              : 'Algo falló en la máquina'
            : a?.status === 'WAITING'
              ? 'Estás en la fila'
              : turn && a?.status === 'QUEUED'
                ? '¡Te toca!'
                : a && a.attempts > 1 && a.status === 'QUEUED'
                  ? 'Lo estamos intentando otra vez'
                  : '¡Se prendió!';
  const tone =
    (a?.status === 'FAILED' && !a.resolution) || p.status === 'UNDERPAID'
      ? 'bad'
      : awaiting || a?.status === 'WAITING'
        ? 'wait'
        : 'good';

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
            <Qr
              value={passQrValue(a.stationId, a.accessCode)}
              label={`Código QR de tu pase para la entrada de ${p.station.name}`}
            />
            <p>
              Muestra el QR a la cámara de la entrada o teclea el código. Te quedan{' '}
              <strong>{a.remaining}</strong> de {a.grantText}.
            </p>
          </div>
        )}

        {a?.status === 'QUEUED' && a.stuck && (
          <p className="line-notice">
            La máquina no ha respondido. Ya le avisamos al encargado: tu pago está registrado y no se pierde.
            Muestra la referencia {p.numRef}.
          </p>
        )}

        {a?.status === 'WAITING' && a.line && (
          <div className="line-spot">
            <p className="eyebrow">Tu lugar en la fila</p>
            <p className="code" aria-label={`Lugar ${a.line.position}`}>
              {a.line.position}
            </p>
            <p>
              Te toca cerca de las <strong>{formatTime(a.line.startsAt)}</strong>. Te avisamos aquí, con
              sonido y vibración; deja abierta esta página.
            </p>
          </div>
        )}

        {a?.kind === 'time' && a.status === 'RUNNING' && a.endsAt && <TimeLeft endsAt={a.endsAt} />}
      </section>

      {p.photoUrl && (
        <section className="card" aria-labelledby="photos-title">
          <h2 id="photos-title">Tus fotos</h2>
          <img
            className="strip"
            src={p.photoUrl}
            alt={`Tira de ${p.grantText} tomada en ${p.station.name}`}
          />
          <a className="button primary" href={p.photoUrl} download="prende-retratos.jpg">
            Descargar mis fotos
          </a>
          <p className="muted small">Se borran solas en 24 horas. Solo las ve quien tiene este enlace.</p>
        </section>
      )}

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

      {!awaiting && <TakeAway stationId={p.station.id} />}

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

/**
 * En un kiosco compartido (el celular junto a la máquina) el recibo se queda en ESE equipo: con este QR
 * quien pagó se lo lleva en su propio celular (sus fotos, su código de acceso, su tiempo restante).
 */
function TakeAway({ stationId }: { stationId: string }) {
  const url = `${window.location.origin}${window.location.pathname}`;
  return (
    <section className="card take-away" aria-labelledby="take-title">
      <h2 id="take-title">Llévate este recibo</h2>
      <Qr value={url} label="Código QR con el enlace a este recibo" />
      <p className="muted">Escanéalo con la cámara de tu celular.</p>
      <button
        type="button"
        className="link"
        onClick={() => {
          navigate(`/k/${stationId}`);
        }}
      >
        Volver al kiosco
      </button>
    </section>
  );
}
