/**
 * Manifiesto de la app instalable (PWA). Con ?start=/m/<estación> el ícono abre directo esa máquina:
 * un celular dedicado queda como «la cabina» o «la lavadora» desde su pantalla principal (ADR 0009).
 * Solo se aceptan rutas propias conocidas: nada de redirigir el ícono a otro sitio.
 */
const START = /^\/(?:[mk]\/[a-z0-9-]{1,40}|operador)?$/;

export function buildManifest(start: unknown, names: (stationId: string) => string | null) {
  const path = typeof start === 'string' && START.test(start) ? start : '/';
  const stationId = /^\/[mk]\/(.+)$/.exec(path)?.[1];
  const stationName = stationId ? names(stationId) : null;
  const machine = path.startsWith('/m/');
  return {
    name: stationName ? `Prende · ${stationName}${machine ? ' (máquina)' : ''}` : 'Prende',
    short_name: stationName ?? 'Prende',
    description: 'Pagas con CoDi y la máquina se enciende sola.',
    lang: 'es-MX',
    // id distinto por ruta: cada máquina se instala como su propia app.
    id: path,
    start_url: path,
    scope: '/',
    display: machine ? 'fullscreen' : 'standalone',
    orientation: machine ? 'portrait' : 'any',
    background_color: '#1b2a4a',
    theme_color: '#2a3a8f',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
