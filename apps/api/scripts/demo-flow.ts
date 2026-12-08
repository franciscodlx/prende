/**
 * Recorrido de punta a punta contra un servidor en marcha (modo simulador):
 *   pnpm dev    # en otra terminal
 *   pnpm demo   # opcional: pnpm demo lavadora-3
 *
 * El script hace de máquina (se conecta con el token de su estación), compra, deja que el
 * «banco» entregue el MISMO webhook tres veces y muestra que la máquina se enciende UNA vez.
 */
import { StaticCatalog } from '../src/infrastructure/catalog/catalog.js';
import { HmacDeviceAuth } from '../src/infrastructure/system/system.js';
import { loadConfig } from '../src/main/config.js';

const config = loadConfig();
const base = process.env['DEMO_BASE_URL'] ?? `http://localhost:${config.port}`;
const stationId = process.argv[2] ?? 'imprime';
const station = StaticCatalog.load(config.stationsFile).findById(stationId);
if (!station || station.kind === 'session') {
  console.error('Usa una estación que encienda algo: imprime, retratos, lavadora-3 o casillero-a');
  process.exit(2);
}
const token = new HmacDeviceAuth(config.deviceSecret).tokenFor(stationId);
const device = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...init.headers },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} → ${res.status} ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

interface Command {
  id: string;
  activationId: string;
  label: string;
}

/** Conexión de la «máquina»: junta las órdenes que llegan por SSE. */
async function connectMachine(signal: AbortSignal, onCommand: (c: Command) => void) {
  const res = await fetch(`${base}/api/devices/${stationId}/stream`, { headers: device, signal });
  if (!res.ok || !res.body) throw new Error(`La máquina no pudo conectar: ${res.status}`);
  const body = res.body;
  void (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for await (const chunk of body) {
        buffer += decoder.decode(chunk, { stream: true });
        let cut: number;
        while ((cut = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const data = /^data: (.+)$/m.exec(frame)?.[1];
          if (frame.startsWith('event: command') && data) onCommand(JSON.parse(data) as Command);
        }
      }
    } catch {
      // fin de la demo
    }
  })();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const controller = new AbortController();
const commands: Command[] = [];
console.log(`\n🔌 La máquina «${station.name}» se conecta a ${base}`);
await connectMachine(controller.signal, (c) => {
  commands.push(c);
  console.log(`   ⚡ orden recibida: encender ${c.label}`);
});
await sleep(200);

const [offer] = station.offers;
if (!offer) throw new Error('La estación no tiene ofertas');
const { purchase, receiptUrl } = await api<{
  purchase: { id: string; amountText: string; grantText: string };
  receiptUrl: string;
}>('/api/purchases', { method: 'POST', body: { stationId, offerId: offer.id, channel: 'qr' } });
console.log(`\n🧾 Cobro CoDi por ${purchase.amountText} (${purchase.grantText}). Recibo: ${receiptUrl}`);

console.log('🏦 El banco confirma el pago y entrega el MISMO webhook 3 veces…');
const paid = await api<{ statuses: number[] }>('/dev/pey/simulate', {
  method: 'POST',
  body: { purchaseId: purchase.id, deliveries: 3 },
});
console.log(`   respuestas del webhook: ${paid.statuses.join(', ')}`);
await sleep(300);
console.log(`   órdenes recibidas por la máquina: ${commands.length} ${commands.length === 1 ? '✅' : '❌'}`);

const command = commands[0];
if (command) {
  await api(`/api/devices/${stationId}/commands/${command.id}/ack`, {
    method: 'POST',
    headers: device,
    body: { result: 'ok' },
  });
  if (station.kind !== 'time') {
    await api(`/api/devices/${stationId}/activations/${command.activationId}/report`, {
      method: 'POST',
      headers: device,
      body: { outcome: 'done' },
    });
  }
}
const receipt = await api<{ status: string; activation: { status: string; endsAt: string | null } | null }>(
  `/api/purchases/${purchase.id}`,
);
console.log(`\n📄 Recibo: compra ${receipt.status}, activación ${receipt.activation?.status ?? '—'}`);
if (receipt.activation?.endsAt) console.log(`   corre hasta ${receipt.activation.endsAt}`);
console.log(
  `🩻 Rayos X (operador): ${base}/operador/rayos-x/${purchase.id} — los 3 avisos, los 2 descartados y la única orden`,
);
controller.abort();
