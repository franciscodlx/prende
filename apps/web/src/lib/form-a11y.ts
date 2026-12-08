/**
 * Sincroniza aria-invalid y aria-describedby con :user-invalid (guía accessible-error-announcement):
 * el error se ve y se anuncia solo después de que la persona interactuó con el campo.
 * Cada campo enlaza su mensaje con data-error="<id del mensaje>".
 */
let installed = false;

const linkError = (el: HTMLElement, shown: boolean) => {
  const errorId = el.dataset['error'];
  if (!errorId) return;
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
  else el.removeAttribute('aria-describedby');
};

export function installFormA11y(): void {
  if (installed) return;
  installed = true;

  const announcer = document.createElement('div');
  announcer.setAttribute('aria-live', 'polite');
  announcer.className = 'visually-hidden';
  document.body.append(announcer);
  let announceTimer: ReturnType<typeof setTimeout> | undefined;
  let announcedField: Element | null = null;
  const flagged = new WeakSet<Element>();
  const announced = new WeakSet<Element>();

  const isField = (t: EventTarget | null): t is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
    t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;

  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
  const isUserInvalid = (el: Element) =>
    supportsUserInvalid ? el.matches(':user-invalid') : el.matches(':invalid') && flagged.has(el);

  const announceError = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) => {
    const error = el.dataset['error'] ? document.getElementById(el.dataset['error']) : null;
    if (!error) return;
    const label = el.labels?.[0]?.textContent.replace(/\s+/g, ' ').replace('*', '').trim();
    clearTimeout(announceTimer);
    announcer.textContent = '';
    announcedField = el;
    announceTimer = setTimeout(() => {
      announcer.textContent = `${label ? `${label}: ` : ''}${error.textContent.trim()}`;
    }, 500);
  };

  const sync = (target: EventTarget | null, announce = false) => {
    if (!isField(target)) return;
    if (isUserInvalid(target)) {
      if (announce && !announced.has(target)) {
        announceError(target);
        announced.add(target);
      }
      target.setAttribute('aria-invalid', 'true');
      linkError(target, true);
      flagged.add(target);
    } else if (flagged.has(target) || target.getAttribute('aria-invalid') !== 'true') {
      target.setAttribute('aria-invalid', 'false');
      linkError(target, false);
      flagged.delete(target);
      announced.delete(target);
      if (announcedField === target) {
        clearTimeout(announceTimer);
        announcer.textContent = '';
      }
    }
  };

  // Todo campo empieza en aria-invalid="false": Firefox y Safari exponen un required vacío como
  // inválido desde la carga. Los campos los monta React después, así que se observan las altas.
  const initField = (node: Node) => {
    if (!(node instanceof Element)) return;
    const fields = node.matches('input, select, textarea')
      ? [node]
      : [...node.querySelectorAll('input, select, textarea')];
    for (const field of fields)
      if (!field.hasAttribute('aria-invalid')) field.setAttribute('aria-invalid', 'false');
  };
  initField(document.body);
  new MutationObserver((mutations) => {
    for (const m of mutations) m.addedNodes.forEach(initField);
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener(
    'blur',
    (e) => {
      if (!supportsUserInvalid && isField(e.target) && e.target.value) flagged.add(e.target);
      sync(e.target, true);
    },
    true,
  );
  document.addEventListener('input', (e) => {
    if (isField(e.target) && e.target.hasAttribute('aria-invalid')) sync(e.target);
  });
  document.addEventListener(
    'change',
    (e) => {
      sync(e.target, true);
    },
    true,
  );
  document.addEventListener(
    'invalid',
    (e) => {
      if (isField(e.target)) {
        flagged.add(e.target);
        announced.add(e.target);
      }
      sync(e.target);
    },
    true,
  );
}
