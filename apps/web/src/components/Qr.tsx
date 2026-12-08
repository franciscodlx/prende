import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

/** Dibuja un QR como imagen con texto alternativo; el contenido nunca se inyecta como HTML. */
export function Qr({ value, label, size = 260 }: { value: string; label: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, {
      errorCorrectionLevel: 'M',
      margin: 4,
      width: size,
      color: { dark: '#000', light: '#fff' },
    })
      .then((url) => {
        if (alive) setSrc(url);
      })
      .catch(() => {
        if (alive) setSrc(null);
      });
    return () => {
      alive = false;
    };
  }, [value, size]);
  if (!src)
    return (
      <div className="qr-placeholder" style={{ inlineSize: size, blockSize: size }} aria-hidden="true" />
    );
  return <img className="qr" src={src} alt={label} width={size} height={size} />;
}
