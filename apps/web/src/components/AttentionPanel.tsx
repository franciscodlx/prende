import { Link } from './Layout';
import { type SubmitEvent, useCallback, useEffect, useState } from 'react';
import { api, ApiError, type AttentionItem } from '../api';
import { useAdminSession } from '../lib/admin-session';
import { announce } from '../lib/announcer';
import { formatTime, KIND } from '../lib/format';
import { useOperatorAlerts } from '../lib/operator-alerts';

const SUGGESTIONS = ['Devolví el dinero en efectivo', 'Se lo entregué a mano', 'Le di otro turno sin costo'];

/**
 * «Requieren atención» (ADR 0011): personas que pagaron y la máquina no cumplió. Lo primero que ve el
 * operador; cuando no hay nada, lo dice en una línea para no ocupar pantalla.
 */
export function AttentionPanel({ refreshKey }: { refreshKey: number }) {
  const { reject } = useAdminSession();
  const [items, setItems] = useState<AttentionItem[] | null>(null);
  const [resolving, setResolving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .attention()
      .then((r) => {
        setItems(r.items);
      })
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 401) reject();
      });
  }, [reject]);

  useEffect(load, [load, refreshKey]);
  // Una orden se vuelve «atorada» con el paso del tiempo, sin ningún evento: se consulta cada 15 s.
  useEffect(() => {
    const id = setInterval(load, 15_000);
    return () => {
      clearInterval(id);
    };
  }, [load]);
  const alerts = useOperatorAlerts(items?.length ?? null);

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setError(null);
    try {
      await fn();
      announce(done);
      setResolving(null);
      load();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) reject();
      else setError(e instanceof ApiError ? e.message : 'No se pudo completar.');
    }
  };

  if (items === null) return null;
  if (items.length === 0) {
    return (
      <section className="card attention ok" aria-labelledby="attn-title">
        <h2 id="attn-title">
          <span aria-hidden="true">✓ </span>Nada pendiente
        </h2>
        <p className="muted">Todas las personas que pagaron recibieron lo suyo o ya fueron atendidas.</p>
        {alerts}
      </section>
    );
  }

  return (
    <section className="card attention" aria-labelledby="attn-title">
      <h2 id="attn-title">
        Requieren atención <span className="count">({items.length})</span>
      </h2>
      <p className="muted">Pagaron y la máquina no cumplió. Reintenta o atiende a la persona y deja nota.</p>
      {alerts}
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      <ul className="attention-list">
        {items.map((it) => (
          <li key={it.activationId} className="attention-item">
            <h3>
              <span aria-hidden="true">{KIND[it.kind].emoji} </span>
              {it.stationName} · {it.grantText} · pagó {it.paidText}
            </h3>
            <p>
              {it.reason === 'stuck' && (
                <strong>
                  La máquina no ha confirmado la orden
                  {it.waitingSince ? ` desde las ${formatTime(it.waitingSince)}` : ''}
                  {it.stationOnline ? '. ' : ' y está desconectada. '}
                </strong>
              )}
              {it.detail ? `Motivo: ${it.detail}. ` : ''}
              {it.failedAt ? `Falló a las ${formatTime(it.failedAt)}. ` : ''}
              Referencia {it.numRef}. {it.attempts > 1 ? `Intentos: ${it.attempts}.` : ''}{' '}
              <Link to={`/operador/rayos-x/${it.purchaseId}`}>
                Rayos X<span className="visually-hidden"> de la referencia {it.numRef}</span>
              </Link>
            </p>
            {it.reason === 'stuck' ? (
              <div className="row">
                <button
                  type="button"
                  className="primary"
                  onClick={() =>
                    void act(
                      () => api.giveUpActivation(it.activationId),
                      `Orden cancelada en ${it.stationName}: ya puedes reintentar o atender a la persona.`,
                    )
                  }
                >
                  Dar por fallida y cancelar la orden
                  <span className="visually-hidden"> {it.stationName}</span>
                </button>
                <p className="hint">
                  Si la máquina vuelve después, ya no la ejecuta. Luego podrás reintentar (orden nueva) o
                  atender a la persona.
                </p>
              </div>
            ) : resolving === it.activationId ? (
              <ResolveForm
                item={it}
                onCancel={() => {
                  setResolving(null);
                }}
                onSubmit={(note) =>
                  void act(() => api.resolveActivation(it.activationId, note), `Atendida: ${it.stationName}.`)
                }
              />
            ) : (
              <div className="row">
                {it.canRetry && (
                  <button
                    type="button"
                    className="primary"
                    onClick={() =>
                      void act(
                        () => api.retryActivation(it.activationId),
                        `Reintentando en ${it.stationName}.`,
                      )
                    }
                  >
                    Reintentar en la máquina<span className="visually-hidden"> {it.stationName}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setResolving(it.activationId);
                  }}
                >
                  Marcar como atendida<span className="visually-hidden"> {it.stationName}</span>
                </button>
              </div>
            )}
            {it.canRetry && !it.stationOnline && (
              <p className="hint">La máquina está desconectada: el reintento le llegará al conectarse.</p>
            )}
            {!it.canRetry && it.attempts >= 3 && (
              <p className="hint">Ya falló {it.attempts} veces: revisa la máquina y atiende a la persona.</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ResolveForm({
  item,
  onSubmit,
  onCancel,
}: {
  item: AttentionItem;
  onSubmit: (note: string) => void;
  onCancel: () => void;
}) {
  const [note, setNote] = useState('');
  const id = `note-${item.activationId}`;
  const submit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSubmit(note);
  };
  return (
    <form onSubmit={submit}>
      <div className="field">
        <label htmlFor={id}>Qué se hizo</label>
        <span id={`${id}-hint`} className="hint">
          La persona lo verá en su recibo.
        </span>
        <textarea
          id={id}
          required
          minLength={3}
          maxLength={200}
          rows={2}
          value={note}
          aria-describedby={`${id}-hint`}
          autoFocus
          onChange={(e) => {
            setNote(e.target.value);
          }}
        />
      </div>
      <div className="row">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            className="chip"
            onClick={() => {
              setNote(s);
            }}
          >
            {s}
          </button>
        ))}
      </div>
      <div className="row">
        <button type="submit" className="primary">
          Guardar nota
        </button>
        <button type="button" className="link" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
