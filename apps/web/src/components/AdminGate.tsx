import { type ReactNode, type SubmitEvent, useMemo, useState } from 'react';
import { session } from '../api';
import { AdminSessionContext } from '../lib/admin-session';
import { formText } from '../lib/format';

/**
 * Pide el token del operador una vez por pestaña (sessionStorage). Si el servidor lo rechaza (401),
 * las pantallas llaman a reject() y se vuelve aquí con el motivo, en vez de reintentar sin token.
 */
export function AdminGate({ children }: { children: ReactNode }) {
  const [token, setToken] = useState(session.token());
  const [rejected, setRejected] = useState(false);
  const value = useMemo(
    () => ({
      reject: () => {
        session.clear();
        setToken(null);
        setRejected(true);
      },
    }),
    [],
  );

  if (token) return <AdminSessionContext value={value}>{children}</AdminSessionContext>;

  const onSubmit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const entered = formText(new FormData(e.currentTarget), 'token');
    if (entered) {
      session.save(entered);
      setRejected(false);
      setToken(entered);
    }
  };
  return (
    <section className="card narrow" aria-labelledby="gate-title">
      <h1 id="gate-title" tabIndex={-1}>
        Entrar como operador
      </h1>
      {rejected && (
        <p className="error-banner" role="alert">
          Ese token no coincide con el del servidor. Revisa el ADMIN_TOKEN y vuelve a intentarlo.
        </p>
      )}
      <form onSubmit={onSubmit}>
        <div className="field">
          <label htmlFor="token">Token del operador</label>
          <span id="token-hint" className="hint">
            Es el ADMIN_TOKEN del .env del servidor. Solo se guarda en esta pestaña.
          </span>
          <input
            id="token"
            name="token"
            type="password"
            autoComplete="current-password"
            required
            aria-describedby="token-hint"
            data-error="token-error"
          />
          <span id="token-error" className="error-msg">
            Escribe el token del operador.
          </span>
        </div>
        <button className="primary" type="submit">
          Entrar
        </button>
      </form>
    </section>
  );
}
