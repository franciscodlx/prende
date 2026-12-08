import { useEffect, useRef, useState } from 'react';
import { parsePassQr, ScanGuard } from '../lib/pass';

interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
type DetectorCtor = new (opts: { formats: string[] }) => Detector;

/** BarcodeDetector existe en Chrome para Android con Google Play (no en el Huawei sin GMS). */
export const canScan = (): boolean => 'BarcodeDetector' in window;

/**
 * Lector del QR del pase con la cámara trasera. Entrega el código una sola vez por ventana
 * (ScanGuard): quedarse frente al lector no gasta entradas.
 */
export function QrScanner({ stationId, onCode }: { stationId: string; onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const onCodeRef = useRef(onCode);
  useEffect(() => {
    onCodeRef.current = onCode;
  });

  useEffect(() => {
    const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
    if (!Ctor) return;
    const detector = new Ctor({ formats: ['qr_code'] });
    const guard = new ScanGuard();
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    const life = { stopped: false };
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
        });
        if (life.stopped || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play().catch(() => undefined);
        timer = setInterval(() => {
          const v = video.current;
          if (!v || v.readyState < 2) return;
          void detector
            .detect(v)
            .then((codes) => {
              for (const { rawValue } of codes) {
                const code = parsePassQr(rawValue, stationId);
                if (code && guard.allow(code)) onCodeRef.current(code);
              }
            })
            .catch(() => undefined);
        }, 300);
      } catch {
        setError('No se pudo abrir la cámara. Usa el teclado.');
      }
    })();
    return () => {
      life.stopped = true;
      clearInterval(timer);
      stream?.getTracks().forEach((t) => {
        t.stop();
      });
    };
  }, [stationId]);

  return (
    <div className="scanner">
      <video ref={video} muted playsInline aria-hidden="true" />
      <p className="muted">{error ?? 'Muestra el QR de tu recibo a la cámara.'}</p>
    </div>
  );
}
