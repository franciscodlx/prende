import { useEffect, useState } from 'react';
import { api, type StationView } from '../api';
import { Layout } from '../components/Layout';
import { Qr } from '../components/Qr';
import { KIND } from '../lib/format';

/**
 * Cartel para pegar en la máquina: quien pasa escanea el QR con su propio celular, elige y paga con
 * CoDi ahí mismo (notificación a su app). Así una máquina no necesita pantalla ni kiosco.
 */
export function Poster({ stationId }: { stationId: string }) {
  const [station, setStation] = useState<StationView | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    api
      .station(stationId)
      .then(setStation)
      .catch(() => {
        setMissing(true);
      });
  }, [stationId]);

  if (missing) {
    return (
      <Layout title="Cartel" kiosk>
        <section className="card narrow">
          <h1 tabIndex={-1}>Esta máquina no existe</h1>
        </section>
      </Layout>
    );
  }
  if (!station) {
    return (
      <Layout title="Cartel" kiosk>
        <p className="muted">Cargando…</p>
      </Layout>
    );
  }
  const url = `${window.location.origin}/k/${station.id}`;
  const shortUrl = url.replace(/^https?:\/\//, '');

  return (
    <Layout title={`Cartel · ${station.name}`} kiosk>
      <div className="poster-actions no-print">
        <button
          type="button"
          className="primary"
          onClick={() => {
            window.print();
          }}
        >
          Imprimir cartel
        </button>
        <p className="muted">Tamaño carta. Pégalo a la altura de la vista, junto a la máquina.</p>
      </div>
      <article className="poster" aria-labelledby="poster-title">
        <p className="poster-brand">
          <span aria-hidden="true">⚡ </span>Prende · {KIND[station.kind].noun}
        </p>
        <h1 id="poster-title" tabIndex={-1}>
          {station.name}
        </h1>
        <p className="poster-lead">Escanea con tu celular y paga con CoDi</p>
        <Qr value={url} size={340} label={`Código QR para comprar en ${station.name}`} />
        <p className="poster-url">{shortUrl}</p>
        <ul className="poster-offers">
          {station.offers.map((o) => (
            <li key={o.id}>
              <span>{o.label}</span>
              <strong>{o.priceText}</strong>
            </li>
          ))}
        </ul>
        <ol className="poster-steps">
          <li>Escanea el código con la cámara.</li>
          <li>Elige y acepta el cobro en la app de tu banco.</li>
          <li>La máquina se enciende sola.</li>
        </ol>
      </article>
    </Layout>
  );
}
