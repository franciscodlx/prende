import { useEffect } from 'react';

/**
 * El celular como máquina: lo que el hardware del teléfono puede hacer de «actuador». Todo es
 * opcional y se detecta: si algo no existe (la linterna en un navegador sin soporte, la vibración en
 * iOS), la máquina sigue funcionando con la pantalla y el sonido.
 */
export type Support = 'ok' | 'no' | 'denied';

export interface PhoneReport {
  torch: Support;
  vibrate: Support;
  sound: Support;
  wakeLock: Support;
  camera: Support;
  fullscreen: Support;
}

let audio: AudioContext | null = null;

/** Sin HTTPS (o en navegadores viejos) no existe mediaDevices aunque los tipos digan lo contrario. */
export const hasCamera = (): boolean =>
  'mediaDevices' in navigator && typeof navigator.mediaDevices.getUserMedia === 'function';
let torchTrack: MediaStreamTrack | null = null;

/** Se llama desde un toque (los navegadores exigen gesto para el audio y la pantalla completa). */
export async function armPhone(want: { torch: boolean; camera: 'user' | 'environment' | null }) {
  const report: PhoneReport = {
    torch: 'no',
    vibrate: 'vibrate' in navigator ? 'ok' : 'no',
    sound: 'no',
    wakeLock: 'wakeLock' in navigator ? 'ok' : 'no',
    camera: 'no',
    fullscreen: 'no',
  };
  try {
    audio ??= new AudioContext();
    await audio.resume();
    report.sound = 'ok';
  } catch {
    report.sound = 'no';
  }
  if (document.fullscreenEnabled && !document.fullscreenElement) {
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      report.fullscreen = 'ok';
    } catch {
      report.fullscreen = 'no';
    }
  } else if (document.fullscreenElement) {
    report.fullscreen = 'ok';
  }
  if (want.torch) report.torch = await openTorch();
  if (want.camera) report.camera = await probeCamera(want.camera);
  return report;
}

async function probeCamera(facing: 'user' | 'environment'): Promise<Support> {
  if (!hasCamera()) return 'no';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing } } });
    stream.getTracks().forEach((t) => {
      t.stop();
    });
    return 'ok';
  } catch (e) {
    return e instanceof DOMException && e.name === 'NotAllowedError' ? 'denied' : 'no';
  }
}

/** La linterna vive en la pista de la cámara trasera: se abre una vez y se deja lista. */
async function openTorch(): Promise<Support> {
  if (torchTrack?.readyState === 'live') return 'ok';
  if (!hasCamera()) return 'no';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
    });
    const [track] = stream.getVideoTracks();
    const caps = (track && 'getCapabilities' in track ? track.getCapabilities() : {}) as { torch?: boolean };
    if (!track || !caps.torch) {
      stream.getTracks().forEach((t) => {
        t.stop();
      });
      return 'no';
    }
    torchTrack = track;
    return 'ok';
  } catch (e) {
    return e instanceof DOMException && e.name === 'NotAllowedError' ? 'denied' : 'no';
  }
}

export async function torch(on: boolean): Promise<void> {
  if (torchTrack?.readyState !== 'live') return;
  try {
    await torchTrack.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
  } catch {
    // Algunos equipos sueltan la linterna al bloquear la pantalla: no rompe la máquina.
  }
}

const sleep = (ms: number) =>
  new Promise<void>((r) => {
    setTimeout(r, ms);
  });

/** Parpadeo: el «abrir el casillero» visible desde lejos. */
export async function blink(times = 3, ms = 250): Promise<void> {
  for (let i = 0; i < times; i++) {
    await torch(true);
    await sleep(ms);
    await torch(false);
    await sleep(ms);
  }
}

export function buzz(pattern: number | number[]): void {
  if ('vibrate' in navigator) navigator.vibrate(pattern);
}

/** Pitido corto con Web Audio (sin archivos de sonido que cargar). */
export async function beep(times = 1, freq = 880, ms = 140): Promise<void> {
  if (!audio || audio.state !== 'running') return;
  for (let i = 0; i < times; i++) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.3, audio.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + ms / 1000);
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + ms / 1000);
    await sleep(ms + 80);
  }
}

/**
 * Pantalla siempre encendida mientras la página es visible. Android suelta el bloqueo al cambiar de
 * app o apagar la pantalla: se vuelve a pedir al regresar. Si la pantalla se apaga, el navegador
 * congela la pestaña, la máquina se desconecta y deja de cobrar (por eso importa tanto).
 */
export function useWakeLock(enabled = true): void {
  useEffect(() => {
    if (!enabled || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const request = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (cancelled) void lock.release();
      } catch {
        // Batería baja o política del sistema: la página sigue funcionando.
      }
    };
    void request();
    const onVisible = () => {
      void request();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release();
    };
  }, [enabled]);
}
