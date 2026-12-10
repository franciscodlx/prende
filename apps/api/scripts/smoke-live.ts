/**
 * Comprobación de producción SIN mover dinero (correr antes de la demo):
 *   pnpm smoke:live                                   # https://prende.franciscodlx.dev
 *   SMOKE_URL=http://localhost:7260 pnpm smoke:live
 *
 * Verifica lo que Pey y las máquinas necesitan: que el webhook llegue a NUESTRA app a través de
 * Cloudflare (401 JSON nuestro, no una página del WAF), que los SSE (pantallas y máquinas) no se
 * queden en un buffer, que la seguridad esté puesta y qué máquinas están conectadas. Con
 * ADMIN_TOKEN (del .env) revisa también el canal de máquinas y las últimas entregas de Pey.
 */
const base = (process.env['SMOKE_URL'] ?? 'https://prende.franciscodlx.dev').replace(/\/$/, '');
const token = process.env['ADMIN_TOKEN'] ?? '';
const admin = { Authorization: `Bearer ${token}` };
let failures = 0;

function report(ok: boolean, label: string, detail = '') {
  if (!ok) failures += 1;
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
}

async function check(label: string, fn: () => Promise<[boolean, string?]>) {
  try {
    const [ok, detail] = await fn();
    report(ok, label, detail);
  } catch (error) {
    report(false, label, error instanceof Error ? error.message : String(error));
  }
}

/** Abre un SSE y devuelve el primer bloque recibido (o falla a los 5 s: hay un buffer en medio). */
async function firstSseChunk(url: string, headers: Record<string, string> = {}) {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => {
    ctrl.abort();
  }, 5_000);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok || !res.body) return { status: res.status, text: '', ms: Date.now() - started };
    const { value } = await res.body.getReader().read();
    return { status: res.status, text: new TextDecoder().decode(value), ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}

console.log(`Smoke de ${base}\n`);

await check('API arriba (/healthz)', async () => {
  const res = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(10_000) });
  const body = (await res.json()) as { ok: boolean; mode: string };
  return [res.ok && body.ok, `modo ${body.mode}`];
});

await check('CSP estricta y HSTS', async () => {
  const res = await fetch(`${base}/`, { signal: AbortSignal.timeout(10_000) });
  const csp = res.headers.get('content-security-policy') ?? '';
  const hsts = res.headers.get('strict-transport-security') ?? '';
  return [
    csp.includes("script-src 'self'") && (base.startsWith('http://') || hsts !== ''),
    csp ? 'presente' : 'sin CSP',
  ];
});

await check('Webhook alcanzable a través de Cloudflare (sin firma → 401 de la app)', async () => {
  const res = await fetch(`${base}/webhooks/pey`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'smoke.test' }),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (res.status === 401 && text.includes('INVALID_SIGNATURE')) return [true, '401 INVALID_SIGNATURE'];
  return [
    false,
    `HTTP ${res.status}${text.startsWith('<') ? ' con HTML: ¿WAF/Bot Fight Mode de Cloudflare?' : ''}`,
  ];
});

await check('La web se sirve en las rutas del kiosco', async () => {
  const res = await fetch(`${base}/k/imprime`, { signal: AbortSignal.timeout(10_000) });
  return [res.ok && (res.headers.get('content-type') ?? '').includes('text/html'), `HTTP ${res.status}`];
});

await check('Máquinas conectadas', async () => {
  const res = await fetch(`${base}/api/stations`, { signal: AbortSignal.timeout(10_000) });
  const { stations } = (await res.json()) as {
    stations: { id: string; mode: string; online: boolean }[];
  };
  const push = stations.filter((s) => s.mode === 'push');
  const online = push.filter((s) => s.online).map((s) => s.id);
  // No es falla: desconectada solo significa que no se le puede cobrar todavía.
  return [res.ok, `${online.length}/${push.length} en línea${online.length ? `: ${online.join(', ')}` : ''}`];
});

/** ¿El token local es el del servidor? Un 401 aquí explica los tres siguientes: se dice una vez. */
async function tokenAccepted(): Promise<boolean> {
  const res = await fetch(`${base}/api/ops/payments`, {
    headers: admin,
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status !== 401) return true;
  report(
    false,
    'ADMIN_TOKEN rechazado por el servidor',
    'no es el del servidor. Usa el suyo sin mostrarlo:\n' +
      `    ADMIN_TOKEN="$(ssh franciscodlx@nitro-lab 'sed -n "s/^ADMIN_TOKEN=//p" ~/prende/.env')" pnpm smoke:live\n` +
      '    o haz que el servidor use tu .env: deploy/deploy.sh --sync-env',
  );
  return false;
}

if (!token) {
  console.log('\n(Sin ADMIN_TOKEN: se omiten SSE, canal de máquinas y entregas recientes)');
} else if (await tokenAccepted()) {
  await check('SSE de pantallas atraviesa el túnel sin buffer (primer evento < 5 s)', async () => {
    // Como el navegador: boleto de un solo uso por encabezado y luego el stream con ?ticket= (ADR 0017).
    const issued = await fetch(`${base}/api/admin/stream-ticket`, { method: 'POST', headers: admin });
    if (!issued.ok) return [false, `boleto: HTTP ${issued.status}`];
    const { ticket } = (await issued.json()) as { ticket: string };
    const r = await firstSseChunk(`${base}/api/admin/stream?ticket=${encodeURIComponent(ticket)}`);
    return [r.text.includes('event: activations'), r.status === 200 ? `${r.ms} ms` : `HTTP ${r.status}`];
  });

  await check('Canal de máquinas: token por estación y reloj del servidor', async () => {
    const link = await fetch(`${base}/api/admin/stations/imprime/device`, {
      headers: admin,
      signal: AbortSignal.timeout(10_000),
    });
    if (!link.ok)
      return [
        false,
        `HTTP ${link.status}${link.status === 401 ? ': el ADMIN_TOKEN local no es el del servidor' : ''}`,
      ];
    const { token: deviceToken } = (await link.json()) as { token: string };
    const sentAt = Date.now();
    const r = await firstSseChunk(`${base}/api/devices/imprime/stream`, {
      Authorization: `Bearer ${deviceToken}`,
    });
    const hello = /data: (.+)/.exec(r.text)?.[1];
    if (!r.text.includes('event: hello') || !hello) return [false, `HTTP ${r.status}`];
    // El tiempo de uso lo cuenta el servidor; un reloj muy desfasado en la máquina confundiría su pantalla.
    const server = Date.parse((JSON.parse(hello) as { serverTime: string }).serverTime);
    const skew = Math.round((server - (sentAt + r.ms / 2)) / 1000);
    return [Math.abs(skew) < 30, `${r.ms} ms, reloj del servidor ${skew >= 0 ? '+' : ''}${skew} s`];
  });

  await check('Entregas recientes del webhook de Pey', async () => {
    const res = await fetch(`${base}/api/ops/payments`, {
      headers: admin,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [false, `HTTP ${res.status}`];
    const body = (await res.json()) as {
      deliveries: { outcome: string; eventType: string; receivedAt: string }[];
    };
    const last = body.deliveries[0];
    return [
      true,
      last
        ? `${body.deliveries.length} recientes; la última: ${last.eventType} → ${last.outcome} (${last.receivedAt})`
        : 'todavía ninguna: haz un cobro de $1 para probar',
    ];
  });
}

console.log(failures === 0 ? '\nTodo listo para la demo.' : `\n${failures} comprobación(es) fallaron.`);
process.exit(failures === 0 ? 0 : 1);
