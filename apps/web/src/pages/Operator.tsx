import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type ActivationView, type StationView } from '../api';
import { AdminGate } from '../components/AdminGate';
import { LivePill } from '../components/bits';
import { Layout, Link } from '../components/Layout';
import { AttentionPanel } from '../components/AttentionPanel';
import { PaymentHealth } from '../components/PaymentHealth';
import { SalesToday } from '../components/SalesToday';
import { Qr } from '../components/Qr';
import { useAdminSession } from '../lib/admin-session';
import { announce } from '../lib/announcer';
import { formatTime, KIND } from '../lib/format';
import { useEventSource } from '../lib/use-event-source';
import { Search } from './XRay';

const STATUS: Record<ActivationView['status'], string> = {
  WAITING: 'En fila (máquina ocupada)',
  QUEUED: 'Esperando a la máquina',
  RUNNING: 'En marcha',
  DONE: 'Completada',
  FAILED: 'Falló: requiere atención',
};

export function Operator() {
  return (
    <Layout title="Operador">
      <AdminGate>
        <Dashboard />
      </AdminGate>
    </Layout>
  );
}

function Dashboard() {
  const { reject } = useAdminSession();
  const [stations, setStations] = useState<StationView[]>([]);
  const [activations, setActivations] = useState<ActivationView[] | null>(null);
  const [live, setLive] = useState(false);
  const [tick, setTick] = useState(0);
  const [fresh, setFresh] = useState<string | null>(null);
  const [attnTick, setAttnTick] = useState(0);

  useEffect(() => {
    // Verifica el token antes de abrir el stream: un 401 devuelve a la entrada con el motivo.
    api
      .activations()
      .then((r) => {
        setActivations(r.activations);
      })
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 401) reject();
      });
    const load = () => {
      api
        .stations()
        .then((r) => {
          setStations(r.stations);
        })
        .catch(() => undefined);
    };
    load();
    const id = setInterval(load, 5000);
    return () => {
      clearInterval(id);
    };
  }, [reject]);

  useEventSource(
    activations === null ? null : api.operatorStreamUrl(),
    {
      activations: (data) => {
        setActivations(data as ActivationView[]);
      },
      domain: (data) => {
        const e = data as { type: string; activationId?: string; stationId: string };
        if (e.type === 'ActivationQueued' || e.type === 'PassIssued') {
          setFresh(e.activationId ?? null);
          announce(`Nuevo pago: se encendió ${e.stationId}.`);
        }
        if (e.type === 'ActivationFailed') announce(`Atención: falló una activación en ${e.stationId}.`);
        if (e.type === 'PaymentConfirmed' || e.type === 'PaymentShort') setTick((t) => t + 1);
        if (
          e.type === 'ActivationFailed' ||
          e.type === 'ActivationRetried' ||
          e.type === 'ActivationResolved'
        ) {
          setAttnTick((t) => t + 1);
          setTick((t) => t + 1);
        }
      },
    },
    setLive,
  );

  const openMachine = async (stationId: string) => {
    // Se abre la ventana ANTES del await para que el navegador no la bloquee como popup.
    const win = window.open('', '_blank');
    try {
      const link = await api.deviceLink(stationId);
      if (win) win.location.href = new URL(link.deviceUrl).pathname + new URL(link.deviceUrl).hash;
    } catch {
      win?.close();
    }
  };

  const names = new Map(stations.map((s) => [s.id, s.name]));
  const togglePause = async (s: StationView) => {
    try {
      const updated = await api.pauseStation(s.id, !s.paused);
      setStations((all) => all.map((x) => (x.id === updated.id ? updated : x)));
      announce(updated.paused ? `${s.name} en pausa: no vende.` : `${s.name} vuelve a vender.`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) reject();
    }
  };
  const [pairing, setPairing] = useState<{ name: string; url: string } | null>(null);
  const pairPhone = async (stationId: string, name: string) => {
    const link = await api.deviceLink(stationId);
    setPairing({ name, url: link.deviceUrl });
  };

  return (
    <>
      <AttentionPanel refreshKey={attnTick} />
      <section className="card" aria-labelledby="op-title">
        <div className="row spread">
          <h1 id="op-title" tabIndex={-1}>
            Operador
          </h1>
          <LivePill on={live} onText="En vivo" offText="Reconectando…" />
        </div>
        <div className="row spread">
          <h2>Máquinas</h2>
          <Link to="/operador/maquinas/nueva" className="button primary">
            Agregar máquina
          </Link>
        </div>
        <table className="items">
          <caption className="visually-hidden">Estado de cada máquina</caption>
          <thead>
            <tr>
              <th scope="col">Máquina</th>
              <th scope="col">Estado</th>
              <th scope="col">Abrir</th>
            </tr>
          </thead>
          <tbody>
            {stations.map((s) => (
              <tr key={s.id}>
                <th scope="row">
                  <span aria-hidden="true">{KIND[s.kind].emoji} </span>
                  {s.name}
                </th>
                <td>
                  {s.paused
                    ? 'En pausa: no vende'
                    : s.mode === 'pass'
                      ? 'Pase con código'
                      : s.online
                        ? 'Conectada'
                        : 'Desconectada'}
                </td>
                <td>
                  <div className="row">
                    <Link to={`/k/${s.id}`}>Kiosco</Link>
                    <button type="button" className="link" onClick={() => void openMachine(s.id)}>
                      Pantalla de la máquina<span className="visually-hidden"> {s.name}</span>
                    </button>
                    <button type="button" className="link" onClick={() => void pairPhone(s.id, s.name)}>
                      Conectar un celular<span className="visually-hidden"> como {s.name}</span>
                    </button>
                    <Link to={`/operador/maquinas/${s.id}`}>
                      Editar<span className="visually-hidden"> {s.name}</span>
                    </Link>
                    <Link to={`/cartel/${s.id}`}>
                      Cartel<span className="visually-hidden"> de {s.name}</span>
                    </Link>
                    <button type="button" className="link" onClick={() => void togglePause(s)}>
                      {s.paused ? 'Reanudar' : 'Pausar'}
                      <span className="visually-hidden"> {s.name}</span>
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {pairing && (
        <PairDialog
          {...pairing}
          onClose={() => {
            setPairing(null);
          }}
        />
      )}

      <section className="card" aria-labelledby="act-title">
        <h2 id="act-title">Activaciones recientes</h2>
        <Search />
        {activations === null ? (
          <p className="muted">Cargando…</p>
        ) : activations.length === 0 ? (
          <p className="empty">Todavía no hay pagos. Abre un kiosco y compra algo de $1.</p>
        ) : (
          <ul className="jobs">
            {activations.map((a) => (
              <li key={a.id} className={`${a.id === fresh ? 'fresh' : ''} ${a.status.toLowerCase()}`}>
                <span className="crew">
                  <span aria-hidden="true">{KIND[a.kind].emoji} </span>
                  {names.get(a.stationId) ?? a.stationId} · {a.grantText}
                </span>
                <span>
                  {STATUS[a.status]}
                  {a.detail ? ` (${a.detail})` : ''}
                </span>
                {a.startedAt && <span className="muted">Desde {formatTime(a.startedAt)}</span>}
                <Link to={`/operador/rayos-x/${a.purchaseId}`}>
                  Rayos X
                  <span className="visually-hidden">
                    {' '}
                    de {names.get(a.stationId) ?? a.stationId} · {a.grantText}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <SalesToday refreshKey={tick} />
      <PaymentHealth refreshKey={tick} />
    </>
  );
}

/**
 * Convertir un celular en la máquina: se escanea este QR con su cámara y queda conectado. El QR lleva el
 * token de la estación (después del #): es la llave de la máquina, así que se advierte no proyectarlo.
 */
function PairDialog({ name, url, onClose }: { name: string; url: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
    };
  }, []);
  return (
    <dialog ref={ref} className="card pair" aria-labelledby="pair-title" onClose={onClose}>
      <h2 id="pair-title">Conectar un celular como «{name}»</h2>
      <p>Escanea este código con la cámara del celular que será la máquina y toca «Preparar este celular».</p>
      <Qr value={url} label={`Código QR para conectar un celular como ${name}`} />
      <p className="error-banner">
        Este código es la llave de la máquina: no lo proyectes ni lo compartas. Ciérralo al terminar.
      </p>
      <button type="button" className="primary" onClick={onClose} autoFocus>
        Listo, cerrar
      </button>
    </dialog>
  );
}
