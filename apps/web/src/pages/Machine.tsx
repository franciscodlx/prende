import { type SubmitEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, type MachineCommand, type StationView } from '../api';
import { LivePill, TimeLeft } from '../components/bits';
import { Layout } from '../components/Layout';
import { PhoneSetup } from '../components/PhoneSetup';
import { canScan, QrScanner } from '../components/QrScanner';
import { announce } from '../lib/announcer';
import { Booth } from '../lib/booth';
import { formText, KIND } from '../lib/format';
import { decide, type MachineState, storageSeen, workDurationMs } from '../lib/machine';
import { beep, blink, buzz, torch, useWakeLock } from '../lib/phone';
import { speak } from '../lib/speech';
import { useEventSource } from '../lib/use-event-source';

const tokenKey = (stationId: string) => `prende.machine.${stationId}.token`;

/**
 * El token llega en el fragmento (#token=…), que nunca viaja al servidor; se guarda y se borra de la
 * URL. Va en localStorage: un celular dedicado a ser la máquina debe reconectarse solo tras reiniciar
 * el navegador o abrirse desde el ícono instalado (ADR 0009). «Olvidar este celular» lo borra.
 */
function useMachineToken(stationId: string): [string | null, (t: string | null) => void] {
  const [token, setToken] = useState<string | null>(() => {
    const fromHash = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (fromHash) {
      localStorage.setItem(tokenKey(stationId), fromHash);
      history.replaceState(null, '', window.location.pathname);
      return fromHash;
    }
    return localStorage.getItem(tokenKey(stationId));
  });
  const save = useCallback(
    (t: string | null) => {
      if (t) localStorage.setItem(tokenKey(stationId), t);
      else localStorage.removeItem(tokenKey(stationId));
      setToken(t);
    },
    [stationId],
  );
  return [token, save];
}

/** Al instalarla («Agregar a la pantalla principal»), el ícono abre directo ESTA máquina. */
function useStationManifest(stationId: string): void {
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) return;
    const previous = link.href;
    link.href = `/manifest.webmanifest?start=${encodeURIComponent(`/m/${stationId}`)}`;
    return () => {
      link.href = previous;
    };
  }, [stationId]);
}

/**
 * Máquina virtual: convierte un celular o tablet viejo en la pantalla de la máquina (o la simula en
 * la demo). Habla el mismo protocolo que el agente: recibe órdenes, las cumple una vez y confirma.
 */
export function Machine({ stationId }: { stationId: string }) {
  const [token, saveToken] = useMachineToken(stationId);
  const [station, setStation] = useState<StationView | null>(null);
  useWakeLock(token !== null);
  useStationManifest(stationId);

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
  const forget = () => {
    saveToken(null);
  };
  return station.mode === 'pass' ? (
    <Gate station={station} token={token} onForget={forget} />
  ) : (
    <PushMachine station={station} token={token} onForget={forget} />
  );
}

function ForgetButton({ onForget }: { onForget: () => void }) {
  return (
    <button
      type="button"
      className="link"
      onClick={() => {
        if (confirm('¿Desconectar este celular de la máquina? Necesitarás el enlace del operador.'))
          onForget();
      }}
    >
      Olvidar este celular
    </button>
  );
}

type Shooting = { shot: number; of: number; count: number | 'flash' | null } | null;

function PushMachine({
  station,
  token,
  onForget,
}: {
  station: StationView;
  token: string;
  onForget: () => void;
}) {
  const [state, setState] = useState<MachineState>({ phase: 'idle' });
  const [shooting, setShooting] = useState<Shooting>(null);
  const [strip, setStrip] = useState<string | null>(null);
  const booth = useMemo(() => (station.kind === 'photo' ? new Booth() : null), [station.kind]);
  useEffect(
    () => () => {
      booth?.close();
    },
    [booth],
  );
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
      // La cabina sin cámara no puede cumplir: lo dice ANTES de encender (el pago queda registrado).
      if (booth && !(await booth.open())) {
        seen.add(command.id);
        await api.ack(station.id, token, command.id, 'failed', 'la cámara de la cabina no está disponible');
        show({ phase: 'idle' }, 'La cabina no tiene cámara disponible. Avisa al encargado.');
        return;
      }
      show({ phase: 'working', command }, `${k.doing}: ${command.label}.`);
      seen.add(command.id);
      await api.ack(station.id, token, command.id, 'ok');
      buzz([200, 80, 200]);
      void beep(2, 990);
      if (command.kind === 'time') {
        void torch(true);
        show({
          phase: 'timed',
          activationId: command.activationId,
          label: command.label,
          endsAt: Date.now() + command.grant.quantity * 60_000,
        });
        return;
      }
      if (booth) {
        try {
          const photo = await booth.shoot(
            command.grant.quantity,
            setShooting,
            `Prende · ${station.name} · ${new Date().toLocaleDateString('es-MX', { dateStyle: 'medium' })}`,
          );
          setStrip((old) => {
            if (old) URL.revokeObjectURL(old);
            return URL.createObjectURL(photo);
          });
          await api.uploadPhoto(station.id, token, command.activationId, photo);
          await api.report(station.id, token, command.activationId, 'done');
          show({ phase: 'finished', label: command.label, kind: command.kind }, `Listo. ${k.done}`);
        } catch (e) {
          setShooting(null);
          const detail = e instanceof Error ? e.message : 'la cabina no pudo tomar las fotos';
          await api.reportFailed(station.id, token, command.activationId, detail);
          show({ phase: 'idle' }, 'La cabina no pudo terminar. Avisa al encargado.');
        }
        return;
      }
      if (command.kind === 'locker') void blink(3);
      if (command.kind === 'print') void beep(Math.min(command.grant.quantity, 10), 520, 80);
      await new Promise((r) => setTimeout(r, workDurationMs(command)));
      await api.report(station.id, token, command.activationId, 'done');
      void beep(1, 1320, 250);
      show({ phase: 'finished', label: command.label, kind: command.kind }, `Listo. ${k.done}`);
    },
    [seen, station.id, station.name, token, show, k, booth],
  );

  useEventSource(
    rejected ? null : api.machineStream(station.id, token),
    {
      // El token de la estación ya no sirve (se regeneró o se olvidó): se pide otra vez.
      unauthorized: () => {
        setRejected(true);
      },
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
    const id = setTimeout(
      () => {
        setState({ phase: 'idle' });
        setStrip(null);
      },
      station.kind === 'photo' ? 20_000 : 8000,
    );
    return () => {
      clearTimeout(id);
    };
  }, [state.phase, station.kind]);

  const onTimeEnd = useCallback(() => {
    const current = stateRef.current;
    if (current.phase !== 'timed') return;
    void torch(false);
    buzz(400);
    void beep(3, 440, 200);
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
        {booth && (
          <BoothView booth={booth} shooting={shooting} strip={state.phase === 'finished' ? strip : null} />
        )}
        <div className="machine-screen">
          {!booth && (
            <span className="machine-emoji" aria-hidden="true">
              {state.phase === 'idle' ? '💤' : k.emoji}
            </span>
          )}
          {state.phase === 'idle' && (
            <p className="big">
              Esperando un pago. Compra en el kiosco: <strong>/k/{station.id}</strong>
            </p>
          )}
          {state.phase === 'working' && !shooting && (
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
      <PhoneSetup
        torch={station.kind === 'time' || station.kind === 'locker'}
        camera={booth ? 'user' : null}
        onReady={() => void booth?.open()}
      />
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
        <ForgetButton onForget={onForget} />
      </section>
    </Layout>
  );
}

/** Vista previa en espejo, cuenta regresiva gigante y destello al disparar; al final, la tira. */
function BoothView({ booth, shooting, strip }: { booth: Booth; shooting: Shooting; strip: string | null }) {
  const attach = useCallback(
    (v: HTMLVideoElement | null) => {
      booth.attach(v);
      if (v) void v.play().catch(() => undefined);
    },
    [booth],
  );
  if (strip) {
    return (
      <figure className="strip-preview">
        <img src={strip} alt="La tira de fotos que se acaba de tomar" />
        <figcaption>Tus fotos ya están en tu recibo.</figcaption>
      </figure>
    );
  }
  return (
    <div className={`booth ${shooting?.count === 'flash' ? 'flash' : ''}`}>
      <video ref={attach} muted playsInline autoPlay aria-hidden="true" />
      {shooting && shooting.count !== null && (
        <p className="booth-count" aria-hidden="true">
          {shooting.count === 'flash' ? '📸' : shooting.count}
        </p>
      )}
      {shooting && (
        <p className="booth-caption">
          Foto {shooting.shot} de {shooting.of}
        </p>
      )}
    </div>
  );
}

/** Entrada de acceso por sesión: valida el código del pase (QR del recibo o teclado). */
function Gate({ station, token, onForget }: { station: StationView; token: string; onForget: () => void }) {
  const [scan, setScan] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const validate = useCallback(
    async (code: string) => {
      setBusy(true);
      try {
        const r = await api.redeem(station.id, token, code);
        const text = `Adelante. Te quedan ${r.remaining} ${r.remaining === 1 ? 'entrada' : 'entradas'}.`;
        setResult({ ok: true, text });
        announce(text);
        speak(text);
        buzz(200);
        void beep(2, 990);
      } catch (err) {
        const text = err instanceof ApiError ? err.message : 'No se pudo validar.';
        setResult({ ok: false, text });
        announce(text);
        buzz([100, 60, 100, 60, 100]);
        void beep(1, 220, 400);
      } finally {
        setBusy(false);
      }
    },
    [station.id, token],
  );

  const onSubmit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    await validate(formText(new FormData(form), 'code'));
    form.reset();
    input.current?.focus();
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
        {canScan() && (
          <div className="field-check">
            <input
              id="scan-qr"
              type="checkbox"
              checked={scan}
              onChange={(e) => {
                setScan(e.target.checked);
              }}
            />
            <label htmlFor="scan-qr">Leer el QR del recibo con la cámara</label>
          </div>
        )}
        {scan && <QrScanner stationId={station.id} onCode={(code) => void validate(code)} />}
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
      <PhoneSetup torch={false} camera={canScan() ? 'environment' : null} />
      <ForgetButton onForget={onForget} />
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
