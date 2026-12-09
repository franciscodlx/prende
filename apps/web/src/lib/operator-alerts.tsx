import { type ReactNode, useEffect, useRef, useState } from 'react';
import { announce } from './announcer';
import { beep } from './phone';

const BASE_TITLE = 'Operador';

/** ¿Hay avisos del sistema en este navegador? En Android Chrome `new Notification` no existe. */
function canNotify(): boolean {
  return typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function';
}

/**
 * Avisos al operador (iteración 11, ADR 0016): cuando sube el número de casos en «Requieren atención»
 * se anuncia, suena y el título de la pestaña lleva la cuenta; con permiso, también un aviso del
 * sistema. Devuelve el botón para activar esos avisos (o nada si no aplica).
 */
export function useOperatorAlerts(count: number | null): ReactNode {
  const previous = useRef<number | null>(null);
  const [permission, setPermission] = useState(() => (canNotify() ? Notification.permission : 'denied'));

  useEffect(() => {
    if (count === null) return;
    document.title = count > 0 ? `(${String(count)}) ${BASE_TITLE} · Prende` : `${BASE_TITLE} · Prende`;
    const before = previous.current;
    previous.current = count;
    if (before === null || count <= before) return;
    const message =
      count - before === 1
        ? 'Alguien pagó y necesita atención.'
        : `${count - before} personas necesitan atención.`;
    announce(message);
    void beep(2, 660, 180);
    if (canNotify() && Notification.permission === 'granted') {
      try {
        new Notification('Prende · Requieren atención', { body: message, tag: 'prende-atencion' });
      } catch {
        // Algunos navegadores solo permiten avisos desde un service worker: basta el sonido y el título.
      }
    }
  }, [count]);

  if (!canNotify() || permission !== 'default') return null;
  return (
    <button
      type="button"
      className="link"
      onClick={() => {
        void Notification.requestPermission().then(setPermission);
      }}
    >
      Avisarme aunque esté en otra pestaña
    </button>
  );
}
