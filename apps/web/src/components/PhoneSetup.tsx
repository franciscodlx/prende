import { useState } from 'react';
import { armPhone, type PhoneReport, type Support } from '../lib/phone';

const LABELS: Record<keyof PhoneReport, { name: string; why: string }> = {
  wakeLock: { name: 'Pantalla siempre encendida', why: 'si se apaga, la máquina se desconecta y no cobra' },
  sound: { name: 'Sonido', why: 'pitidos al encender, en cada foto y al terminar' },
  vibrate: { name: 'Vibración', why: 'aviso táctil al encender y al abrir' },
  torch: { name: 'Linterna', why: 'hace de relé: se prende mientras corre el tiempo' },
  camera: { name: 'Cámara', why: 'toma las fotos o lee el QR del pase' },
  fullscreen: { name: 'Pantalla completa', why: 'sin barras del navegador' },
};

const MARK: Record<Support, string> = { ok: '✓', no: '—', denied: '✘' };
const STATE: Record<Support, string> = {
  ok: 'lista',
  no: 'no disponible en este equipo',
  denied: 'permiso negado',
};

/**
 * «Preparar este celular»: un toque pide lo que el navegador solo da con gesto (sonido, pantalla
 * completa) y los permisos de cámara/linterna. Muestra qué quedó listo y qué no, en palabras.
 */
export function PhoneSetup({
  torch,
  camera,
  onReady,
}: {
  torch: boolean;
  camera: 'user' | 'environment' | null;
  onReady?: (report: PhoneReport) => void;
}) {
  const [report, setReport] = useState<PhoneReport | null>(null);
  const [busy, setBusy] = useState(false);
  const wanted = (Object.keys(LABELS) as (keyof PhoneReport)[]).filter(
    (k) => (k !== 'torch' || torch) && (k !== 'camera' || camera),
  );

  const arm = async () => {
    setBusy(true);
    try {
      const r = await armPhone({ torch, camera });
      setReport(r);
      onReady?.(r);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card phone-setup" aria-labelledby="setup-title">
      <h2 id="setup-title">Este celular es la máquina</h2>
      {!report ? (
        <>
          <p className="muted">
            Toca una vez para usar la pantalla, el sonido{torch ? ', la linterna' : ''}
            {camera ? ' y la cámara' : ''} de este equipo. Déjalo conectado al cargador.
          </p>
          <button type="button" className="primary big-button" disabled={busy} onClick={() => void arm()}>
            {busy ? 'Preparando…' : 'Preparar este celular'}
          </button>
        </>
      ) : (
        <>
          <ul className="checklist">
            {wanted.map((k) => (
              <li key={k} className={report[k]}>
                <span aria-hidden="true">{MARK[report[k]]}</span> <strong>{LABELS[k].name}</strong>:{' '}
                {STATE[report[k]]} <span className="muted">— {LABELS[k].why}</span>
              </li>
            ))}
          </ul>
          <button type="button" className="link" onClick={() => void arm()}>
            Volver a intentar
          </button>
        </>
      )}
    </section>
  );
}
