import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import { api, ApiError, type Kind, type StationInput } from '../api';
import { AdminGate } from '../components/AdminGate';
import { Layout, Link } from '../components/Layout';
import { useAdminSession } from '../lib/admin-session';
import { announce } from '../lib/announcer';
import { KIND, UNIT_PLURAL } from '../lib/format';
import { navigate } from '../lib/router';

const KINDS: { kind: Kind; hint: string }[] = [
  { kind: 'print', hint: 'Cobra por hoja y manda imprimir.' },
  { kind: 'photo', hint: 'Cobra por foto; un celular puede ser la cabina.' },
  { kind: 'time', hint: 'Cobra por minuto; se puede recargar mientras corre.' },
  { kind: 'locker', hint: 'Cobra por apertura de una puerta.' },
  { kind: 'session', hint: 'Cobra por entrada; da un código o QR.' },
];

/** Sugerencias al elegir el tipo: se pueden cambiar; $1 para probar sin miedo (Pey no tiene sandbox). */
const SUGGESTED: Record<Kind, OfferRow[]> = {
  print: [{ label: '1 hoja', price: '1', quantity: '1' }],
  photo: [{ label: 'Tira de 4 fotos', price: '1', quantity: '4' }],
  time: [
    { label: '15 minutos', price: '1', quantity: '15' },
    { label: '30 minutos', price: '2', quantity: '30' },
  ],
  locker: [{ label: 'Abrir casillero', price: '1', quantity: '1' }],
  session: [{ label: 'Pase de 1 entrada', price: '1', quantity: '1' }],
};

interface OfferRow {
  id?: string;
  label: string;
  price: string;
  quantity: string;
}

export function StationEditor({ stationId }: { stationId: string | null }) {
  return (
    <Layout title={stationId ? 'Editar máquina' : 'Nueva máquina'}>
      <AdminGate>
        <Editor stationId={stationId} />
      </AdminGate>
    </Layout>
  );
}

function Editor({ stationId }: { stationId: string | null }) {
  const { reject } = useAdminSession();
  const [loaded, setLoaded] = useState(stationId === null);
  const [kind, setKind] = useState<Kind>('print');
  const [name, setName] = useState('');
  const [place, setPlace] = useState('');
  const [offers, setOffers] = useState<OfferRow[]>(SUGGESTED.print);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!stationId) return;
    api
      .station(stationId)
      .then((s) => {
        setKind(s.kind);
        setName(s.name);
        setPlace(s.place);
        setOffers(
          s.offers.map((o) => ({
            id: o.id,
            label: o.label,
            price: String(o.price),
            quantity: String(o.quantity),
          })),
        );
        setLoaded(true);
      })
      .catch(() => {
        setError('No encontramos esa máquina.');
        setLoaded(true);
      });
  }, [stationId]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const chooseKind = (k: Kind) => {
    setKind(k);
    if (!touched) setOffers(SUGGESTED[k]);
  };
  const setOffer = (i: number, patch: Partial<OfferRow>) => {
    setTouched(true);
    setOffers((all) => all.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  };

  const onSubmit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const input: StationInput = {
      name,
      kind,
      place,
      offers: offers.map((o) => ({
        ...(o.id ? { id: o.id } : {}),
        label: o.label,
        price: Number(o.price),
        quantity: Number(o.quantity),
      })),
    };
    setBusy(true);
    setError(null);
    try {
      const saved = stationId ? await api.updateStation(stationId, input) : await api.createStation(input);
      announce(stationId ? `Cambios guardados en ${saved.name}.` : `${saved.name} dada de alta.`);
      navigate('/operador');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        reject();
        return;
      }
      setError(err instanceof ApiError ? err.message : 'No pudimos guardar. Intenta de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  if (!loaded) return <p className="muted">Cargando…</p>;
  const unit = UNIT_PLURAL[kind];

  return (
    <section className="card" aria-labelledby="editor-title">
      <p>
        <Link to="/operador">← Volver al operador</Link>
      </p>
      <h1 id="editor-title" tabIndex={-1}>
        {stationId ? `Editar «${name}»` : 'Nueva máquina'}
      </h1>
      {stationId && (
        <p className="muted">
          Dirección fija: <code>/k/{stationId}</code>. No cambia aunque renombres la máquina, así que el
          cartel impreso y el celular conectado siguen funcionando.
        </p>
      )}
      {error && (
        <p className="error-banner" role="alert" tabIndex={-1} ref={errorRef}>
          {error}
        </p>
      )}
      <form onSubmit={(e) => void onSubmit(e)}>
        {stationId ? (
          <p>
            Tipo:{' '}
            <strong>
              <span aria-hidden="true">{KIND[kind].emoji} </span>
              {KIND[kind].noun}
            </strong>
            . <span className="hint">No se puede cambiar: para otro tipo, da de alta otra máquina.</span>
          </p>
        ) : (
          <fieldset>
            <legend>Tipo de máquina</legend>
            <div className="kinds">
              {KINDS.map(({ kind: k, hint }) => (
                <div key={k} className="offer">
                  <input
                    type="radio"
                    id={`kind-${k}`}
                    name="kind"
                    value={k}
                    checked={kind === k}
                    onChange={() => {
                      chooseKind(k);
                    }}
                    aria-describedby={`kind-${k}-hint`}
                  />
                  <label htmlFor={`kind-${k}`}>
                    <span className="offer-label">
                      <span aria-hidden="true">{KIND[k].emoji} </span>
                      {KIND[k].noun}
                    </span>
                    <span id={`kind-${k}-hint`} className="hint">
                      {hint}
                    </span>
                  </label>
                </div>
              ))}
            </div>
          </fieldset>
        )}

        <div className="field">
          <label htmlFor="name">Nombre</label>
          <span id="name-hint" className="hint">
            Así la verá quien paga, por ejemplo «Cabina Plaza Norte».
          </span>
          <input
            id="name"
            required
            minLength={2}
            maxLength={40}
            value={name}
            aria-describedby="name-hint"
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="place">Dónde está</label>
          <span id="place-hint" className="hint">
            En palabras, para encontrarla: «Planta baja, junto a la entrada».
          </span>
          <input
            id="place"
            maxLength={120}
            value={place}
            aria-describedby="place-hint"
            onChange={(e) => {
              setPlace(e.target.value);
            }}
          />
        </div>

        <fieldset>
          <legend>Qué vende</legend>
          <p className="hint">
            Cada opción es un botón en el kiosco. Mínimo $1 por opción (CoDi). Cambiar precios no afecta lo ya
            vendido.
          </p>
          {offers.map((o, i) => (
            <fieldset key={o.id ?? `nueva-${i}`} className="offer-row">
              <legend>Opción {i + 1}</legend>
              <div className="field">
                <label htmlFor={`offer-${i}-label`}>Nombre de la opción</label>
                <input
                  id={`offer-${i}-label`}
                  required
                  maxLength={60}
                  value={o.label}
                  onChange={(e) => {
                    setOffer(i, { label: e.target.value });
                  }}
                />
              </div>
              <div className="row">
                <div className="field">
                  <label htmlFor={`offer-${i}-price`}>Precio en pesos</label>
                  <input
                    id={`offer-${i}-price`}
                    type="number"
                    inputMode="decimal"
                    min="1"
                    max="10000"
                    step="0.01"
                    required
                    value={o.price}
                    onChange={(e) => {
                      setOffer(i, { price: e.target.value });
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`offer-${i}-quantity`}>Cantidad de {unit}</label>
                  <input
                    id={`offer-${i}-quantity`}
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="1440"
                    step="1"
                    required
                    value={o.quantity}
                    onChange={(e) => {
                      setOffer(i, { quantity: e.target.value });
                    }}
                  />
                </div>
              </div>
              {offers.length > 1 && (
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    setTouched(true);
                    setOffers((all) => all.filter((_, j) => j !== i));
                    announce(`Opción ${i + 1} quitada.`);
                  }}
                >
                  Quitar opción {i + 1}
                </button>
              )}
            </fieldset>
          ))}
          {offers.length < 6 && (
            <button
              type="button"
              onClick={() => {
                setTouched(true);
                setOffers((all) => [...all, { label: '', price: '1', quantity: '1' }]);
                requestAnimationFrame(() => document.getElementById(`offer-${offers.length}-label`)?.focus());
              }}
            >
              Agregar opción
            </button>
          )}
        </fieldset>

        <button className="primary big-button" type="submit" disabled={busy}>
          {busy ? 'Guardando…' : stationId ? 'Guardar cambios' : 'Dar de alta'}
        </button>
      </form>
    </section>
  );
}
