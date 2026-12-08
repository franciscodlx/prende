import type { Request, Response } from 'express';

/** Abre un canal Server-Sent Events con latido; devuelve la función para emitir. */
export function openSse(
  req: Request,
  res: Response,
  onClose: () => void,
): (event: string, data: unknown) => void {
  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    // Evita que proxies (Caddy, Cloudflare) acumulen la respuesta.
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const heartbeat = setInterval(() => res.write(': latido\n\n'), 25_000);
  req.on('close', () => {
    clearInterval(heartbeat);
    onClose();
  });
  return (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
}
