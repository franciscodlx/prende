import express, { type Express, type Request } from 'express';
import helmet from 'helmet';
import type { DevicePresence, EventStream } from '../../application/ports.js';
import type { CreatePurchase } from '../../application/use-cases/create-purchase.js';
import type { DeviceProtocol } from '../../application/use-cases/device-protocol.js';
import type { AttendFailures } from '../../application/use-cases/attention.js';
import type { ManageStations } from '../../application/use-cases/manage-stations.js';
import type { PhotoBooth } from '../../application/use-cases/photos.js';
import type { SalesReport } from '../../application/use-cases/sales.js';
import { PHOTO_MAX_BYTES } from '../../domain/photo.js';
import type { HandlePaymentNotification } from '../../application/use-cases/handle-payment-notification.js';
import type { GetPaymentDiagnostics } from '../../application/use-cases/payment-diagnostics.js';
import type { GetPaymentTrace } from '../../application/use-cases/payment-trace.js';
import type { RunPreflight } from '../../application/use-cases/preflight.js';
import { InvalidSignatureError } from '../../application/errors.js';
import type { GetPurchaseView, ListActivations, ListStations } from '../../application/use-cases/views.js';
import type { DeviceCommand } from '../../domain/device-command.js';
import type { DomainEvent } from '../../domain/events.js';
import { bearerOf, requireAdmin } from './auth.js';
import { errorHandler } from './errors.js';
import { buildManifest } from './manifest.js';
import type { Logger } from './logger.js';
import {
  ackBody,
  createPurchaseBody,
  pauseBody,
  redeemBody,
  reportBody,
  resolveBody,
  salesQuery,
  simulateBody,
  stationBody,
} from './schemas.js';
import { FixedWindowLimiter, limitPerClient } from './rate-limit.js';
import { openSse } from './sse.js';
import { StreamTickets } from './stream-tickets.js';

export type SimulatePayment = (input: {
  purchaseId: string;
  amount?: number;
  deliveries?: number;
}) => Promise<{ transactionId: string; statuses: number[] }>;

export interface HttpDeps {
  listStations: ListStations;
  createPurchase: CreatePurchase;
  getPurchaseView: GetPurchaseView;
  listActivations: ListActivations;
  handleNotification: HandlePaymentNotification;
  reconcile: () => Promise<{ checked: number; applied: number; failed: number }>;
  diagnostics: GetPaymentDiagnostics;
  paymentTrace: GetPaymentTrace;
  preflight: RunPreflight;
  device: DeviceProtocol;
  photos: PhotoBooth;
  manageStations: ManageStations;
  attention: AttendFailures;
  sales: SalesReport;
  presence: DevicePresence;
  deviceTokenFor: (stationId: string) => string;
  events: EventStream;
  adminToken: string;
  /** Topes por cliente (IP según Cloudflare): cobros por minuto y tokens de operador equivocados. */
  limits: { purchasesPerClientPerMinute: number; adminFailures: number };
  publicBaseUrl: string;
  logger: Logger;
  /** Solo en PEY_MODE=simulator. */
  simulate?: SimulatePayment;
  /** Directorio de la web compilada (iteración 2). */
  staticDir?: string;
}

function headersOf(req: Request): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.headers)) out[k.toLowerCase()] = Array.isArray(v) ? v.join(' ') : v;
  return out;
}

/** Lo que viaja a la máquina: sin datos de quien pagó. */
const toWire = (c: DeviceCommand) => ({
  id: c.id,
  activationId: c.activationId,
  action: c.action,
  ...c.payload,
  createdAt: c.createdAt.toISOString(),
});

export function createHttpApp(deps: HttpDeps): Express {
  const app = express();
  const admin = requireAdmin(deps.adminToken, new FixedWindowLimiter(deps.limits.adminFailures, 15 * 60_000));
  const tickets = new StreamTickets();
  const purchaseLimit = limitPerClient(
    new FixedWindowLimiter(deps.limits.purchasesPerClientPerMinute, 60_000),
    'Demasiados cobros desde este dispositivo. Espera un minuto.',
  );
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback, uniquelocal');
  app.use(
    helmet({
      // CSP estricta: solo scripts propios; QR como data: URL. Sin upgrade-insecure-requests para
      // que funcione en http://localhost (en producción TLS lo pone Cloudflare).
      contentSecurityPolicy: {
        directives: {
          // blob: para la vista previa de la tira en la cabina (canvas → JPEG local).
          'img-src': ["'self'", 'data:', 'blob:'],
          'script-src': ["'self'", 'https://static.cloudflareinsights.com'],
          'connect-src': ["'self'", 'https://cloudflareinsights.com'],
          upgradeInsecureRequests: null,
        },
      },
    }),
  );

  app.get('/manifest.webmanifest', (req, res) => {
    const manifest = buildManifest(req.query['start'], (id) => {
      try {
        return deps.listStations.one(id).name;
      } catch {
        return null;
      }
    });
    res.type('application/manifest+json').set('Cache-Control', 'no-cache').send(JSON.stringify(manifest));
  });

  app.get('/healthz', (_req, res) => {
    res.json({ ok: true, mode: deps.simulate ? 'simulator' : 'live' });
  });

  // ── Webhook de Pey: cuerpo CRUDO (la firma se calcula sobre los bytes exactos) ──
  app.post('/webhooks/pey', express.raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    let result;
    try {
      result = await deps.handleNotification.execute(raw, headersOf(req));
    } catch (error) {
      // Aviso con firma inválida: no se procesa, pero la prueba de $1 debe poder decir por qué (ADR 0015).
      if (error instanceof InvalidSignatureError) deps.diagnostics.recordRejected(new Date(), error.message);
      throw error;
    }
    deps.logger.info({ outcome: result.outcome, purchaseId: result.purchaseId }, 'webhook de Pey procesado');
    if (result.outcome === 'unconfirmed') {
      // Pey aún no da el cargo como pagado: pedimos reintento en lugar de encender la máquina.
      res.status(503).set('Retry-After', '30').json({ outcome: result.outcome });
      return;
    }
    res.status(200).json({ outcome: result.outcome });
  });

  app.use(express.json({ limit: '32kb' }));

  // ── Kiosco (público) ──
  app.get('/api/stations', (_req, res) => {
    res.json({ stations: deps.listStations.execute() });
  });

  app.get('/api/stations/:id', (req, res) => {
    res.json(deps.listStations.one(req.params.id));
  });

  app.post('/api/purchases', purchaseLimit, async (req, res) => {
    const body = createPurchaseBody.parse(req.body);
    const purchase = await deps.createPurchase.execute({
      stationId: body.stationId,
      offerId: body.offerId,
      channel: body.channel === 'qr' ? 'CODI_QR' : 'CODI_PUSH',
      ...(body.phone ? { phone: body.phone } : {}),
      ...(body.extendsActivationId ? { extendsActivationId: body.extendsActivationId } : {}),
    });
    res.status(201).json({
      purchase: deps.getPurchaseView.execute(purchase.id),
      receiptUrl: `${deps.publicBaseUrl}/r/${purchase.id}`,
    });
  });

  // ── Recibo privado (el id es un UUID inadivinable) ──
  app.get('/api/purchases/:id', (req, res) => {
    res.json(deps.getPurchaseView.execute(req.params.id));
  });

  // Tira de retratos: privada como el recibo (mismo UUID) y temporal (ADR 0009).
  app.get('/api/purchases/:id/photo', (req, res) => {
    const photo = deps.photos.forPurchase(req.params.id);
    res
      .status(200)
      .set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, max-age=300',
        'Content-Disposition': 'inline; filename="prende-retratos.jpg"',
      })
      .end(Buffer.from(photo.bytes));
  });

  app.get('/api/purchases/:id/stream', (req, res) => {
    const id = req.params.id;
    const initial = deps.getPurchaseView.execute(id); // 404 antes de abrir el stream
    let unsubscribe = () => undefined as unknown;
    const send = openSse(req, res, () => unsubscribe());
    send('purchase', initial);
    let activationId = initial.activation?.id ?? initial.extendsActivationId;
    unsubscribe = deps.events.subscribe((event) => {
      const mine =
        event.purchaseId === id || ('activationId' in event && event.activationId === activationId);
      if (!mine) return;
      const view = deps.getPurchaseView.execute(id);
      activationId = view.activation?.id ?? activationId;
      send('domain', redactForPublic(event));
      send('purchase', view);
    });
  });

  // ── Máquina: token propio de su estación (Bearer) o boleto de un solo uso (navegador) ──
  app.post('/api/devices/:stationId/stream-ticket', (req, res) => {
    const { stationId } = req.params;
    deps.device.authenticate(stationId, bearerOf(req));
    res.json({ ticket: tickets.issue(`device:${stationId}`) });
  });

  app.get('/api/devices/:stationId/stream', (req, res) => {
    const { stationId } = req.params;
    if (!tickets.redeem(req.query['ticket'], `device:${stationId}`)) {
      deps.device.authenticate(stationId, bearerOf(req));
    }
    const leave = deps.presence.connect(stationId);
    let unsubscribe = () => undefined as unknown;
    const send = openSse(req, res, () => {
      unsubscribe();
      leave();
    });
    deps.logger.info({ stationId }, 'máquina conectada');
    send('hello', { stationId, serverTime: new Date().toISOString() });
    // Entrega «al menos una vez»: todo lo pendiente al conectar; la máquina deduplica por id.
    for (const command of deps.device.pending(stationId)) send('command', toWire(command));
    unsubscribe = deps.events.subscribe((event) => {
      if (event.stationId !== stationId) return;
      if (event.type === 'CommandIssued') {
        const command = deps.device.pending(stationId).find((c) => c.id === event.commandId);
        if (command) send('command', toWire(command));
      } else if (event.type === 'PassRedeemed') {
        send('domain', redactForPublic(event));
      }
    });
  });

  const device = (req: Request): string => {
    const stationId = String(req.params['stationId']);
    deps.device.authenticate(stationId, bearerOf(req));
    return stationId;
  };

  app.post('/api/devices/:stationId/commands/:commandId/ack', (req, res) => {
    const stationId = device(req);
    const body = ackBody.parse(req.body);
    res.json(deps.device.ack(stationId, req.params.commandId, body.result, body.detail));
  });

  app.post('/api/devices/:stationId/activations/:activationId/report', (req, res) => {
    const stationId = device(req);
    const body = reportBody.parse(req.body);
    deps.device.report(stationId, req.params.activationId, body.outcome, body.detail);
    res.status(204).end();
  });

  // La cabina sube la tira (JPEG crudo). Se autentica ANTES de leer el cuerpo: nadie sin token
  // nos hace guardar 4 MB en memoria.
  app.post(
    '/api/devices/:stationId/activations/:activationId/photo',
    (req, _res, next) => {
      device(req);
      next();
    },
    express.raw({ type: 'image/jpeg', limit: PHOTO_MAX_BYTES }),
    (req, res) => {
      const bytes = Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : new Uint8Array();
      deps.photos.attach(req.params.stationId, req.params.activationId, bytes);
      res.status(204).end();
    },
  );

  app.post('/api/devices/:stationId/redeem', (req, res) => {
    const stationId = device(req);
    res.json(deps.device.redeem(stationId, redeemBody.parse(req.body).code.trim()));
  });

  // ── Operador ──
  app.get('/api/admin/activations', admin, (_req, res) => {
    res.json({ activations: deps.listActivations.execute() });
  });

  app.get('/api/admin/stations/:id/device', admin, (req, res) => {
    const station = deps.listStations.one(String(req.params['id']));
    const token = deps.deviceTokenFor(station.id);
    res.json({
      stationId: station.id,
      token,
      deviceUrl: `${deps.publicBaseUrl}/m/${station.id}#token=${token}`,
    });
  });

  // ── Catálogo y ventas (iteración 5, ADR 0010) ──
  const stationView = (id: string) => deps.listStations.one(id);
  app.post('/api/admin/stations', admin, (req, res) => {
    const station = deps.manageStations.create(stationBody.parse(req.body));
    deps.logger.info({ stationId: station.id }, 'máquina dada de alta');
    res.status(201).json(stationView(station.id));
  });

  app.put('/api/admin/stations/:id', admin, (req, res) => {
    const station = deps.manageStations.update(String(req.params['id']), stationBody.parse(req.body));
    res.json(stationView(station.id));
  });

  app.post('/api/admin/stations/:id/pause', admin, (req, res) => {
    const station = deps.manageStations.setPaused(String(req.params['id']), pauseBody.parse(req.body).paused);
    res.json(stationView(station.id));
  });

  // ── Atender fallas (iteración 6, ADR 0011) ──
  // Rayos X de una compra: por id o por la referencia del recibo (ADR 0014).
  app.get('/api/admin/trace/:ref', admin, (req, res) => {
    res.json(deps.paymentTrace.execute(String(req.params['ref']).trim()));
  });

  // Prueba de $1 guiada: revisión de la configuración sin exponer secretos (ADR 0015).
  app.get('/api/admin/preflight', admin, async (_req, res) => {
    res.json(await deps.preflight.execute());
  });

  app.get('/api/admin/attention', admin, (_req, res) => {
    res.json({ items: deps.attention.list() });
  });

  app.post('/api/admin/activations/:id/retry', admin, (req, res) => {
    const id = String(req.params['id']);
    deps.attention.retry(id);
    deps.logger.info({ activationId: id }, 'el operador reintentó una activación fallida');
    res.status(204).end();
  });

  app.post('/api/admin/activations/:id/give-up', admin, (req, res) => {
    deps.attention.giveUp(String(req.params['id']));
    deps.logger.warn({ activationId: req.params['id'] }, 'orden sin confirmar dada por fallida');
    res.status(204).end();
  });

  app.post('/api/admin/activations/:id/resolve', admin, (req, res) => {
    const id = String(req.params['id']);
    deps.attention.resolve(id, resolveBody.parse(req.body).note);
    deps.logger.info({ activationId: id }, 'el operador atendió una activación fallida');
    res.status(204).end();
  });

  app.get('/api/admin/sales', admin, (req, res) => {
    const q = salesQuery.parse(req.query);
    res.json(deps.sales.execute(new Date(q.from), new Date(q.to)));
  });

  app.post('/api/admin/stream-ticket', admin, (_req, res) => {
    res.json({ ticket: tickets.issue('admin') });
  });

  app.get(
    '/api/admin/stream',
    (req, res, next) => {
      if (tickets.redeem(req.query['ticket'], 'admin')) next();
      else admin(req, res, next);
    },
    (req, res) => {
      let unsubscribe = () => undefined as unknown;
      const send = openSse(req, res, () => unsubscribe());
      send('activations', deps.listActivations.execute());
      unsubscribe = deps.events.subscribe((event) => {
        send('domain', redactForPublic(event));
        send('activations', deps.listActivations.execute());
      });
    },
  );

  // ── Diagnóstico: ¿están llegando las notificaciones del banco? ──
  app.get('/api/ops/payments', admin, (_req, res) => {
    res.json({ mode: deps.simulate ? 'simulator' : 'live', ...deps.diagnostics.execute() });
  });

  app.post('/api/ops/reconcile', admin, async (_req, res) => {
    res.json(await deps.reconcile());
  });

  // ── Simulador (sin dinero real) ──
  const simulate = deps.simulate;
  if (simulate) {
    app.post('/dev/pey/simulate', async (req, res) => {
      res.json(await simulate(simulateBody.parse(req.body)));
    });
  }

  if (deps.staticDir) {
    const dir = deps.staticDir;
    // Los assets llevan hash en el nombre (inmutables); index.html siempre se revalida tras un deploy.
    app.use(
      express.static(dir, {
        index: false,
        setHeaders: (res, path) => {
          res.setHeader(
            'Cache-Control',
            path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
          );
        },
      }),
    );
    app.get(/^\/(?!api\/|webhooks\/|dev\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile('index.html', { root: dir });
    });
  }

  app.use(errorHandler(deps.logger));
  return app;
}

/** Los eventos van a pantallas: sin identificadores de transacción bancaria. */
function redactForPublic(event: DomainEvent): Omit<DomainEvent, 'transactionId'> {
  if ('transactionId' in event) {
    const { transactionId: _omit, ...rest } = event;
    return rest;
  }
  return event;
}
