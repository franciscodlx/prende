import { useEffect, useState } from 'react';
import { api, type StationView } from '../api';
import { LivePill } from '../components/bits';
import { Layout, Link } from '../components/Layout';
import { formatMoney, KIND } from '../lib/format';

/** Escaparate: las máquinas disponibles y cómo funciona en tres pasos. */
export function Home() {
  const [stations, setStations] = useState<StationView[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const load = () => {
      api
        .stations()
        .then((r) => {
          setStations(r.stations);
          setError(false);
        })
        .catch(() => {
          setError(true);
        });
    };
    load();
    const id = setInterval(load, 10_000);
    return () => {
      clearInterval(id);
    };
  }, []);

  return (
    <Layout title="Máquinas">
      <section className="card hero" aria-labelledby="home-title">
        <h1 id="home-title" tabIndex={-1}>
          Pagas con CoDi y la máquina se enciende sola
        </h1>
        <ol className="steps">
          <li>Elige qué quieres en la máquina.</li>
          <li>Paga con la app de tu banco: escaneas un QR o aceptas una notificación.</li>
          <li>La máquina se enciende sola. Sin fichas, sin tarjetas, sin esperar a nadie.</li>
        </ol>
      </section>

      <section aria-labelledby="stations-title" className="stack">
        <h2 id="stations-title">Máquinas</h2>
        {error && (
          <p className="error-banner" role="alert">
            No pudimos cargar las máquinas. Revisa tu conexión.
          </p>
        )}
        {stations === null && !error && <p className="muted">Cargando…</p>}
        <ul className="stations">
          {stations?.map((s) => (
            <li key={s.id} className="card station">
              <span className="station-emoji" aria-hidden="true">
                {KIND[s.kind].emoji}
              </span>
              <div className="stack">
                <h3>
                  <Link to={`/k/${s.id}`}>{s.name}</Link>
                </h3>
                <p className="muted">{s.place}</p>
                {s.paused ? (
                  <span className="live-pill">En pausa</span>
                ) : s.mode === 'push' ? (
                  <LivePill on={s.online} onText="Lista para usarse" offText="Desconectada" />
                ) : (
                  <span className="live-pill on">Pase con código</span>
                )}
                <p>Desde {formatMoney(Math.min(...s.offers.map((o) => o.price)))}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </Layout>
  );
}
