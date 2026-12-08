import { beep, buzz, hasCamera } from './phone';
import { cropTo4x3, FRAME, stripLayout } from './strip';

/**
 * Cabina de retratos con la cámara frontal del celular. Mantiene la vista previa abierta (la persona
 * se acomoda antes de pagar) y, al llegar la orden, dispara N fotos con cuenta regresiva y arma la tira.
 */
export class Booth {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;

  attach(video: HTMLVideoElement | null): void {
    this.video = video;
    if (video && this.stream) video.srcObject = this.stream;
  }

  get ready(): boolean {
    return this.stream?.getVideoTracks()[0]?.readyState === 'live';
  }

  async open(): Promise<boolean> {
    if (this.ready) return true;
    if (!hasCamera()) return false;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      if (this.video) this.video.srcObject = this.stream;
      return true;
    } catch {
      return false;
    }
  }

  close(): void {
    this.stream?.getTracks().forEach((t) => {
      t.stop();
    });
    this.stream = null;
  }

  /** Dispara la sesión: tick(3,2,1) por foto, «flash» al disparar; devuelve la tira en JPEG. */
  async shoot(
    shots: number,
    tick: (state: { shot: number; of: number; count: number | 'flash' | null }) => void,
    footer: string,
    tickMs = 800,
  ): Promise<Blob> {
    const video = this.video;
    if (!video || !this.ready) throw new Error('La cámara de la cabina no está disponible');
    await waitForFrame(video);
    const layout = stripLayout(shots);
    const canvas = document.createElement('canvas');
    canvas.width = layout.width;
    canvas.height = layout.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Este navegador no puede armar la tira');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, layout.width, layout.height);

    for (let i = 0; i < layout.cells.length; i++) {
      for (let n = 3; n >= 1; n--) {
        tick({ shot: i + 1, of: shots, count: n });
        void beep(1, 660, 90);
        await sleep(tickMs);
      }
      tick({ shot: i + 1, of: shots, count: 'flash' });
      void beep(1, 1320, 180);
      buzz(60);
      const cell = layout.cells[i];
      if (cell) {
        const { sx, sy, sw, sh } = cropTo4x3(video.videoWidth, video.videoHeight);
        // Espejo: la persona se ve como en un espejo, igual que en la vista previa.
        ctx.save();
        ctx.translate(cell.x + FRAME.width, cell.y);
        ctx.scale(-1, 1);
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, FRAME.width, FRAME.height);
        ctx.restore();
      }
      await sleep(300);
    }
    tick({ shot: shots, of: shots, count: null });
    ctx.fillStyle = '#1b2a4a';
    ctx.font = '600 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(footer, layout.width / 2, layout.footerY);
    return encode(canvas);
  }
}

/** JPEG por debajo del tope del servidor (4 MB): baja la calidad si hace falta. */
async function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  for (const quality of [0.85, 0.7, 0.5]) {
    const blob = await new Promise<Blob | null>((r) => {
      canvas.toBlob(r, 'image/jpeg', quality);
    });
    if (blob && blob.size < 3.9 * 1024 * 1024) return blob;
  }
  throw new Error('La tira quedó demasiado pesada');
}

function waitForFrame(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= 2 && video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve) => {
    video.addEventListener(
      'loadeddata',
      () => {
        resolve();
      },
      { once: true },
    );
  });
}

const sleep = (ms: number) =>
  new Promise<void>((r) => {
    setTimeout(r, ms);
  });
