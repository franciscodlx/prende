import { type SubmitEvent, useEffect, useState } from 'react';
import { api, ApiError, type StationView } from '../api';
import { LivePill } from '../components/bits';
import { Layout } from '../components/Layout';
import { announce } from '../lib/announcer';
import { formText, KIND, lineNotice, phoneDigits } from '../lib/format';
import { useWakeLock } from '../lib/phone';
import { navigate } from '../lib/router';

/**
 * Pantalla del kiosco junto a la máquina: elegir, elegir cómo pagar, pagar. Pensada para tocar
 * con el pulgar, leer de lejos y usarse con lector de pantalla o solo con teclado.
 */
export function Kiosk({ stationId }: { stationId: string }) {
  const [station, setStation] = useState<StationView | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [channel, setChannel] = useState<'qr' | 'push'>('qr');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Un celular junto a la máquina hace de kiosco: que no se apague la pantalla.
  useWakeLock();

  useEffect(() => {
    let wasOnline: boolean | null = null;
    const load = () => {
      api
        .station(stationId)
        .then((s) => {
          setStation(s);
          if (wasOnline !== null && wasOnline !== s.online && s.mode === 'push') {
            announce(s.online ? 'La máquina volvió a conectarse.' : 'La máquina se desconectó.');
          }
          wasOnline = s.online;
        })
        .catch((e: unknown) => {
          if (e instanceof ApiError && e.status === 404) setNotFound(true);
        });
    };
    load();
    const id = setInterval(load, 5000);
    return () => {
      clearInterval(id);
    };
  }, [stationId]);

  if (notFound) {
    return (
      <Layout title="Máquina no encontrada" kiosk>
        <section className="card narrow">
          <h1 tabIndex={-1}>Esta máquina no existe</h1>
        </section>
      </Layout>
    );
  }
  if (!station) {
    return (
      <Layout title="Cargando" kiosk>
        <p className="muted">Cargando…</p>
      </Layout>
    );
  }

  const offline = station.mode === 'push' && !station.online;
  const full = station.line?.full ?? false;
  const blocked = station.paused || offline || full;
  const notice = station.paused || offline ? null : lineNotice(station.line);

  const onSubmit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const offerId = formText(data, 'offer');
    const phone = phoneDigits(formText(data, 'phone'));
    setBusy(true);
    setError(null);
    try {
      const { purchase } = await api.buy({
        stationId,
        offerId,
        channel,
        ...(channel === 'push' ? { phone } : {}),
      });
      navigate(`/r/${purchase.id}`);
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : 'No pudimos generar el cobro. Intenta de nuevo.';
      // Tope por celular (ADR 0013): el QR sigue disponible, así que se ofrece de inmediato.
      if (err instanceof ApiError && err.status === 429 && channel === 'push') setChannel('qr');
      setError(message);
      announce(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Layout title={station.name} kiosk>
      <section className="card" aria-labelledby="kiosk-title">
        <p className="eyebrow">
          <span aria-hidden="true">{KIND[station.kind].emoji} </span>
          {KIND[station.kind].noun} · {station.place}
        </p>
        <h1 id="kiosk-title" tabIndex={-1}>
          {station.name}
        </h1>
        {station.paused && (
          <p className="error-banner">
            Esta máquina está en pausa por mantenimiento. No se puede comprar ahora.
          </p>
        )}
        {!station.paused && station.mode === 'push' && (
          <LivePill
            on={station.online}
            onText="Máquina lista"
            offText="Máquina desconectada: no se puede cobrar ahora"
          />
        )}

        {notice && (
          <p className={full ? 'error-banner' : 'line-notice'}>
            <span aria-hidden="true">⏳ </span>
            {notice}
          </p>
        )}

        {error && (
          <p className="error-banner" role="alert">
            {error}
          </p>
        )}

        <form onSubmit={(e) => void onSubmit(e)}>
          <fieldset>
            <legend>¿Qué quieres?</legend>
            <div className="offers">
              {station.offers.map((o, i) => (
                <div key={o.id} className="offer">
                  <input
                    type="radio"
                    id={`offer-${o.id}`}
                    name="offer"
                    value={o.id}
                    defaultChecked={i === 0}
                  />
                  <label htmlFor={`offer-${o.id}`}>
                    <span className="offer-label">{o.label}</span>
                    <span className="offer-price">{o.priceText}</span>
                  </label>
                </div>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend>¿Cómo quieres pagar?</legend>
            <div className="segmented">
              <input
                type="radio"
                id="pay-qr"
                name="channel"
                value="qr"
                checked={channel === 'qr'}
                onChange={() => {
                  setChannel('qr');
                }}
              />
              <label htmlFor="pay-qr">Escanear QR</label>
              <input
                type="radio"
                id="pay-push"
                name="channel"
                value="push"
                checked={channel === 'push'}
                onChange={() => {
                  setChannel('push');
                }}
              />
              <label htmlFor="pay-push">Notificación a mi celular</label>
            </div>
          </fieldset>

          {channel === 'push' && (
            <div className="field">
              <label htmlFor="phone">Celular con la app de tu banco</label>
              <span id="phone-hint" className="hint">
                10 dígitos. Te llega la solicitud de cobro CoDi; no guardamos tu número completo.
              </span>
              <input
                id="phone"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                required
                pattern="(\+?52\s?1?)?[\s\-]*(\d[\s\-]*){10}"
                aria-describedby="phone-hint"
                data-error="phone-error"
              />
              <span id="phone-error" className="error-msg">
                Escribe un celular de 10 dígitos.
              </span>
            </div>
          )}

          <button className="primary big-button" type="submit" disabled={busy || blocked}>
            {busy
              ? 'Generando cobro…'
              : station.paused
                ? 'Máquina en pausa'
                : offline
                  ? 'Máquina desconectada'
                  : full
                    ? 'Fila llena'
                    : station.line?.busy || station.line?.waiting
                      ? 'Pagar y apartar mi turno'
                      : 'Pagar con CoDi'}
          </button>
          {offline && !station.paused && (
            <p className="hint">
              No te cobramos nada mientras la máquina no esté conectada. Intenta en un minuto.
            </p>
          )}
        </form>
      </section>
    </Layout>
  );
}
