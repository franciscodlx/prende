import { type SubmitEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, type MachineCommand, type StationView } from '../api';
import { LivePill, TimeLeft } from '../components/bits';
import { Layout } from '../components/Layout';
import { announce } from '../lib/announcer';
import { formText, KIND } from '../lib/format';
import { decide, type MachineState, storageSeen, workDurationMs } from '../lib/machine';
import { speak } from '../lib/speech';
import { useEventSource } from '../lib/use-event-source';

const tokenKey = (stationId: string) => `prende.machine.${stationId}.token`;

/** El token llega en el fragmento (#token=…), que nunca viaja al servidor; se guarda y se borra de la URL. */
function useMachineToken(stationId: string): [string | null, (t: string) => void] {
  const [token, setToken] = useState<string | null>(() => {
    const fromHash = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (fromHash) {
      sessionStorage.setItem(tokenKey(stationId), fromHash);
      history.replaceState(null, '', window.location.pathname);
      return fromHash;
    }
    return sessionStorage.getItem(tokenKey(stationId));
  });
  const save = useCallback(
    (t: string) => {
      sessionStorage.setItem(tokenKey(stationId), t);
      setToken(t);
    },
    [stationId],
  );
  return [token, save];
}

/**
 * Máquina virtual: convierte un celular o tablet viejo en la pantalla de la máquina (o la simula en
 * la demo). Habla el mismo protocolo que el agente: recibe órdenes, las cumple una vez y confirma.
 */
export function Machine({ stationId }: { stationId: string }) {
  const [token, saveToken] = useMachineToken(stationId);
  const [station, setStation] = useState<StationView | null>(null);

  useEffect(() => {
    api
      .station(stationId)
      .then(setStation)
      .catch(() => {
        setStation(null);
      });
  }, [stationId]);

  if (!token) return <TokenForm stationId={stationId} onToken={saveToken} />;
  if (!station) {
    return (
      <Layout title="Máquina" kiosk>
        <p className="muted">Cargando…</p>
      </Layout>
    );
  }
  return station.mode === 'pass' ? (
    <Gate station={station} token={token} />
  ) : (
    <PushMachine station={station} token={token} />
  );
}

function PushMachine({ station, token }: { station: StationView; token: string }) {
  const [state, setState] = useState<MachineState>({ phase: 'idle' });
  const [online, setOnline] = useState(false);
  const [failNext, setFailNext] = useState(false);
  const [rejected, setRejected] = useState(false);
  const stateRef = useRef(state);
  const failRef = useRef(failNext);
  useEffect(() => {
    stateRef.current = state;
    failRef.current = failNext;
  });
  const seen = useMemo(() => storageSeen(station.id), [station.id]);
  const queue = useRef(Promise.resolve());
  const k = KIND[station.kind];

  const show = useCallback((next: MachineState, message?: string) => {
    setState(next);
    if (message) {
      announce(message);
      speak(message);
    }
  }, []);

  const handle = useCallback(
    async (command: MachineCommand) => {
      const decision = decide(command, seen, stateRef.current);
      if (decision.type === 'ack-only') {
        await api.ack(station.id, token, command.id, 'ok');
        return;
      }
      if (decision.type === 'extend') {
        seen.add(command.id);
        await api.ack(station.id, token, command.id, 'ok');
        const current = stateRef.current;
        if (decision.endsAt && current.phase === 'timed') {
          show({ ...current, endsAt: decision.endsAt }, `Recarga recibida: más ${command.label}.`);
        }
        return;
      }
      if (failRef.current) {
        seen.add(command.id);
        setFailNext(false);
        await api.ack(station.id, token, command.id, 'failed', 'falla simulada en la demo');
        show({ phase: 'idle' }, 'La máquina reportó una falla.');
        return;
      }
      show({ phase: 'working', command }, `${k.doing}: ${command.label}.`);
      seen.add(command.id);
      await api.ack(station.id, token, command.id, 'ok');
      if (command.kind === 'time') {
        show({
          phase: 'timed',
          activationId: command.activationId,
          label: command.label,
          endsAt: Date.now() + command.grant.quantity * 60_000,
        });
        return;
      }
      await new Promise((r) => setTimeout(r, workDurationMs(command)));
      await api.report(station.id, token, command.activationId, 'done');
      show({ phase: 'finished', label: command.label, kind: command.kind }, `Listo. ${k.done}`);
    },
    [seen, station.id, token, show, k],
  );

  useEventSource(
    rejected ? null : api.machineStreamUrl(station.id, token),
    {
      command: (data) => {
        // En serie: dos órdenes seguidas no se pisan.
        queue.current = queue.current
          .then(() => handle(data as MachineCommand))
          .catch((e: unknown) => {
            if (e instanceof ApiError && e.status === 401) setRejected(true);
          });
      },
    },
    setOnline,
  );

  // Tras un «listo», la pantalla vuelve a esperar al siguiente cliente.
  useEffect(() => {
    if (state.phase !== 'finished') return;
    const id = setTimeout(() => {
      setState({ phase: 'idle' });
    }, 8000);
    return () => {
      clearTimeout(id);
    };
  }, [state.phase]);

  const onTimeEnd = useCallback(() => {
    const current = stateRef.current;
    if (current.phase !== 'timed') return;
    void api.report(station.id, token, current.activationId, 'done');
    show({ phase: 'finished', label: current.label, kind: 'time' }, `Tiempo terminado. ${k.done}`);
  }, [station.id, token, show, k]);

  if (rejected)
    return (
      <TokenForm
        stationId={station.id}
        onToken={() => {
          location.reload();
        }}
        rejected
      />
    );

  return (
    <Layout title={`Máquina · ${station.name}`} kiosk>
      <section className={`card machine ${state.phase}`} aria-labelledby="machine-title">
        <div className="row spread">
          <p className="eyebrow">
            {k.noun} · {station.place}
          </p>
          <LivePill on={online} onText="Conectada a Prende" offText="Sin conexión (reintentando)" />
        </div>
        <h1 id="machine-title" tabIndex={-1}>
          {station.name}
        </h1>
        <div className="machine-screen">
          <span className="machine-emoji" aria-hidden="true">
            {state.phase === 'idle' ? '💤' : k.emoji}
          </span>
          {state.phase === 'idle' && (
            <p className="big">
              Esperando un pago. Compra en el kiosco: <strong>/k/{station.id}</strong>
            </p>
          )}
          {state.phase === 'working' && (
            <p className="big">
              {k.doing}: <strong>{state.command.label}</strong>
            </p>
          )}
          {state.phase === 'timed' && (
            <>
              <p className="big">Encendida · {state.label}</p>
              <TimeLeft endsAt={new Date(state.endsAt).toISOString()} onEnd={onTimeEnd} />
            </>
          )}
          {state.phase === 'finished' && <p className="big">¡Listo! {k.done}</p>}
        </div>
      </section>
      <section className="card" aria-labelledby="demo-title">
        <h2 id="demo-title">Controles de la demo</h2>
        <div className="field-check">
          <input
            id="fail-next"
            type="checkbox"
            checked={failNext}
            onChange={(e) => {
              setFailNext(e.target.checked);
            }}
          />
          <label htmlFor="fail-next">Simular una falla en la próxima orden (por ejemplo, sin papel)</label>
        </div>
      </section>
    </Layout>
  );
}

/** Entrada de acceso por sesión: valida el código del pase. */
function Gate({ station, token }: { station: StationView; token: string }) {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const onSubmit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const code = formText(new FormData(form), 'code');
    setBusy(true);
    try {
      const r = await api.redeem(station.id, token, code);
      const text = `Adelante. Te quedan ${r.remaining} ${r.remaining === 1 ? 'entrada' : 'entradas'}.`;
      setResult({ ok: true, text });
      announce(text);
      speak(text);
    } catch (err) {
      const text = err instanceof ApiError ? err.message : 'No se pudo validar.';
      setResult({ ok: false, text });
      announce(text);
    } finally {
      setBusy(false);
      form.reset();
      input.current?.focus();
    }
  };

  return (
    <Layout title={`Entrada · ${station.name}`} kiosk>
      <section className="card machine" aria-labelledby="gate-title">
        <p className="eyebrow">Acceso por sesión · {station.place}</p>
        <h1 id="gate-title" tabIndex={-1}>
          {station.name}
        </h1>
        {result && (
          <p className={`gate-result ${result.ok ? 'ok' : 'no'}`}>
            {result.ok ? '✔ ' : '✘ '}
            {result.text}
          </p>
        )}
        <form onSubmit={(e) => void onSubmit(e)}>
          <div className="field">
            <label htmlFor="code">Código de acceso</label>
            <span id="code-hint" className="hint">
              Los 6 dígitos de tu recibo.
            </span>
            <input
              ref={input}
              id="code"
              name="code"
              className="code-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              pattern="\d{6}"
              maxLength={6}
              aria-describedby="code-hint"
              data-error="code-error"
            />
            <span id="code-error" className="error-msg">
              Escribe los 6 dígitos.
            </span>
          </div>
          <button className="primary big-button" type="submit" disabled={busy}>
            {busy ? 'Validando…' : 'Entrar'}
          </button>
        </form>
      </section>
    </Layout>
  );
}

function TokenForm({
  stationId,
  onToken,
  rejected = false,
}: {
  stationId: string;
  onToken: (t: string) => void;
  rejected?: boolean;
}) {
  const onSubmit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const t = formText(new FormData(e.currentTarget), 'device-token');
    if (t) onToken(t);
  };
  return (
    <Layout title="Conectar máquina" kiosk>
      <section className="card narrow" aria-labelledby="token-title">
        <h1 id="token-title" tabIndex={-1}>
          Conectar la máquina «{stationId}»
        </h1>
        {rejected && (
          <p className="error-banner" role="alert">
            El servidor rechazó el token de esta máquina.
          </p>
        )}
        <p className="muted">Abre el enlace de la máquina desde la pantalla del operador, o pega su token.</p>
        <form onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="device-token">Token de la máquina</label>
            <input id="device-token" name="device-token" type="password" required autoComplete="off" />
          </div>
          <button className="primary" type="submit">
            Conectar
          </button>
        </form>
      </section>
    </Layout>
  );
}
