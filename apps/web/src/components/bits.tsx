import { useEffect, useState } from 'react';
import { clock, spokenDuration } from '../lib/format';

/** Estado de conexión de una máquina o un stream. No es región viva: los cambios los anuncia quien los causa. */
export function LivePill({ on, onText, offText }: { on: boolean; onText: string; offText: string }) {
  return <span className={`live-pill${on ? ' on' : ''}`}>{on ? onText : offText}</span>;
}

/** Hook de reloj que avanza cada segundo mientras el componente está montado. */
export function useNow(active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [active]);
  return now;
}

/**
 * Cuenta regresiva grande para el tiempo de uso. Lo visual cambia cada segundo; para el lector de
 * pantalla se expone la duración en palabras, redondeada al minuto, para no generar ruido.
 */
export function TimeLeft({ endsAt, onEnd }: { endsAt: string; onEnd?: () => void }) {
  const now = useNow();
  const left = Math.max(0, Math.round((Date.parse(endsAt) - now) / 1000));
  useEffect(() => {
    if (left === 0) onEnd?.();
  }, [left, onEnd]);
  const spoken = spokenDuration(left > 60 ? Math.ceil(left / 60) * 60 : left);
  return (
    <p className="time-left">
      <span aria-hidden="true">{clock(left)}</span>
      <span className="visually-hidden">Quedan {spoken}</span>
    </p>
  );
}
