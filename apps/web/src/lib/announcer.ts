/**
 * Una sola región viva «polite» por página (guía de accesibilidad): los cambios que llegan
 * por SSE (pago recibido, máquina encendida) se anuncian aquí, nunca con regiones por componente.
 */
let region: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function ensureRegion(): HTMLElement {
  if (region?.isConnected) return region;
  region = document.createElement('div');
  region.setAttribute('aria-live', 'polite');
  region.setAttribute('aria-atomic', 'true');
  region.className = 'visually-hidden';
  region.dataset['testid'] = 'announcer';
  document.body.append(region);
  return region;
}

export function announce(message: string): void {
  const el = ensureRegion();
  clearTimeout(timer);
  el.textContent = '';
  // Pequeño retraso para no pisar lo que el lector de pantalla esté diciendo.
  timer = setTimeout(() => {
    el.textContent = message;
  }, 250);
}
