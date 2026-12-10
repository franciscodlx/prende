import { useEffect, useRef } from 'react';
import { ApiError } from '../api';

/**
 * Origen del stream: una URL fija (recibo público) o una función que arma la URL con un boleto NUEVO de
 * un solo uso en cada conexión (operador y máquina, ADR 0017).
 */
export type StreamSource = string | (() => Promise<string>);

/**
 * Suscripción SSE; se cierra al desmontar. Con URL fija usa la reconexión nativa de EventSource. Con
 * boletos la reconexión es propia (la nativa repetiría un boleto ya usado): espera creciente hasta 15 s.
 * Si pedir el boleto da 401, deja de intentar y llama al manejador `unauthorized`.
 */
export function useEventSource(
  source: StreamSource | null,
  handlers: Record<string, (data: unknown) => void>,
  onStateChange?: (connected: boolean) => void,
): void {
  const handlersRef = useRef(handlers);
  const stateRef = useRef(onStateChange);
  useEffect(() => {
    handlersRef.current = handlers;
    stateRef.current = onStateChange;
  });

  // Para funciones nuevas en cada render (p. ej. () => api.x(id)), la identidad que cuenta es la clave.
  const key = typeof source === 'function' ? 'ticketed' : source;
  const sourceRef = useRef(source);
  useEffect(() => {
    sourceRef.current = source;
  });

  useEffect(() => {
    const initial = sourceRef.current;
    if (!initial) return;
    let stopped = false;
    let es: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;

    const attach = (url: string, manualRetry: boolean) => {
      es = new EventSource(url);
      for (const name of Object.keys(handlersRef.current)) {
        es.addEventListener(name, (e: MessageEvent<string>) => {
          handlersRef.current[name]?.(JSON.parse(e.data));
        });
      }
      es.onopen = () => {
        delay = 1000;
        stateRef.current?.(true);
      };
      es.onerror = () => {
        stateRef.current?.(false);
        if (!manualRetry) return; // EventSource reintenta solo con la misma URL
        es?.close();
        schedule();
      };
    };

    const connect = () => {
      const current = sourceRef.current;
      if (stopped || !current) return;
      if (typeof current === 'string') {
        attach(current, false);
        return;
      }
      current()
        .then((url) => {
          if (!stopped) attach(url, true);
        })
        .catch((e: unknown) => {
          stateRef.current?.(false);
          if (e instanceof ApiError && e.status === 401) {
            handlersRef.current['unauthorized']?.(null);
            return;
          }
          schedule();
        });
    };

    const schedule = () => {
      if (stopped) return;
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, 15_000);
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      es?.close();
    };
  }, [key]);
}
