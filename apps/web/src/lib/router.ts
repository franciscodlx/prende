import { useEffect, useState } from 'react';

/** Enrutador mínimo con la History API: cinco pantallas no justifican una dependencia. */
export function usePath(): string {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const onPop = () => {
      setPath(window.location.pathname);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
    };
  }, []);
  return path;
}

export function navigate(to: string): void {
  window.history.pushState(null, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
  // Las SPA deben mover el foco al nuevo encabezado principal.
  requestAnimationFrame(() => document.querySelector<HTMLElement>('h1')?.focus());
}

export type Route =
  | { name: 'home' }
  | { name: 'operator' }
  | { name: 'kiosk'; stationId: string }
  | { name: 'receipt'; id: string }
  | { name: 'machine'; stationId: string }
  | { name: 'stationEditor'; stationId: string | null }
  | { name: 'poster'; stationId: string }
  | { name: 'xray'; ref: string }
  | { name: 'testCharge' }
  | { name: 'notFound' };

const STATION = '([a-z0-9][a-z0-9-]{1,39})';

export function matchRoute(path: string): Route {
  if (path === '/' || path === '') return { name: 'home' };
  if (path === '/operador') return { name: 'operator' };
  if (path === '/operador/prueba') return { name: 'testCharge' };
  if (path === '/operador/maquinas/nueva') return { name: 'stationEditor', stationId: null };
  let e = new RegExp(`^/operador/maquinas/${STATION}/?$`).exec(path);
  if (e?.[1]) return { name: 'stationEditor', stationId: e[1] };
  e = /^\/operador\/rayos-x\/([A-Za-z0-9-]{1,64})\/?$/.exec(path);
  if (e?.[1]) return { name: 'xray', ref: e[1] };
  e = new RegExp(`^/cartel/${STATION}/?$`).exec(path);
  if (e?.[1]) return { name: 'poster', stationId: e[1] };
  let m = new RegExp(`^/k/${STATION}/?$`).exec(path);
  if (m?.[1]) return { name: 'kiosk', stationId: m[1] };
  m = new RegExp(`^/m/${STATION}/?$`).exec(path);
  if (m?.[1]) return { name: 'machine', stationId: m[1] };
  m = /^\/r\/([A-Za-z0-9-]{8,64})\/?$/.exec(path);
  if (m?.[1]) return { name: 'receipt', id: m[1] };
  return { name: 'notFound' };
}
