import { useEffect, useState } from 'react';

/**
 * Vigencia del cobro (mm:ss). No es región viva: anunciar cada segundo sería ruido.
 * Al vencer llama a onExpire una sola vez.
 */
export function Countdown({ until, onExpire }: { until: string; onExpire: () => void }) {
  const end = Date.parse(until);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, []);
  const left = Math.max(0, Math.round((end - now) / 1000));
  useEffect(() => {
    if (left === 0) onExpire();
  }, [left, onExpire]);
  const mm = String(Math.floor(left / 60)).padStart(2, '0');
  const ss = String(left % 60).padStart(2, '0');
  return (
    <p className="muted">
      Vigente por <time dateTime={`PT${left}S`}>{`${mm}:${ss}`}</time>
    </p>
  );
}
