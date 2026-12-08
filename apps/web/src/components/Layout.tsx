import { type ReactNode, useEffect } from 'react';
import { navigate } from '../lib/router';
import { useServerInfo } from '../lib/server-info';

const LINKS = [
  { to: '/', label: 'Máquinas' },
  { to: '/operador', label: 'Operador' },
] as const;

export function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

/**
 * Marco común. `kiosk` oculta la navegación: en el kiosco y en la pantalla de la máquina la persona
 * no debe perderse en otras secciones.
 */
export function Layout({
  title,
  children,
  kiosk = false,
}: {
  title: string;
  children: ReactNode;
  kiosk?: boolean;
}) {
  const info = useServerInfo();
  useEffect(() => {
    document.title = `${title} · Prende`;
  }, [title]);
  return (
    <>
      <a className="skip-link visually-hidden" href="#contenido">
        Saltar al contenido
      </a>
      <header className="topbar">
        <span className="brand">
          <svg aria-hidden="true" viewBox="0 0 32 32" width="28" height="28">
            <rect width="32" height="32" rx="8" fill="currentColor" />
            <path d="M18 4 8 18h7l-2 10 11-15h-7z" fill="var(--color-accent)" />
          </svg>
          Prende
        </span>
        {!kiosk && (
          <nav aria-label="Principal">
            <ul>
              {LINKS.map((l) => (
                <li key={l.to}>
                  <a
                    href={l.to}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                      e.preventDefault();
                      navigate(l.to);
                    }}
                    aria-current={location.pathname === l.to ? 'page' : undefined}
                  >
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </header>
      <main id="contenido">
        {info?.mode === 'simulator' && (
          <p className="sim-banner" role="note">
            Modo demostración: los pagos se simulan, no se mueve dinero real.
          </p>
        )}
        {children}
      </main>
    </>
  );
}
