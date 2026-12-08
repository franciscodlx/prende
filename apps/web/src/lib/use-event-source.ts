import { useEffect, useRef } from 'react';

/** Suscripción SSE con reconexión nativa de EventSource; se cierra al desmontar. */
export function useEventSource(
  url: string | null,
  handlers: Record<string, (data: unknown) => void>,
  onStateChange?: (connected: boolean) => void,
): void {
  const handlersRef = useRef(handlers);
  const stateRef = useRef(onStateChange);
  useEffect(() => {
    handlersRef.current = handlers;
    stateRef.current = onStateChange;
  });

  useEffect(() => {
    if (!url) return;
    const source = new EventSource(url);
    const names = Object.keys(handlersRef.current);
    const listeners = names.map((name) => {
      const listener = (e: MessageEvent<string>) => {
        handlersRef.current[name]?.(JSON.parse(e.data));
      };
      source.addEventListener(name, listener);
      return [name, listener] as const;
    });
    source.onopen = () => stateRef.current?.(true);
    source.onerror = () => stateRef.current?.(false);
    return () => {
      for (const [name, listener] of listeners) source.removeEventListener(name, listener);
      source.close();
    };
  }, [url]);
}
