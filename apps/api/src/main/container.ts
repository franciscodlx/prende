import type { Clock, IdGenerator, PaymentGateway } from '../application/ports.js';
import { CreatePurchase } from '../application/use-cases/create-purchase.js';
import { DeviceProtocol } from '../application/use-cases/device-protocol.js';
import { AttendFailures } from '../application/use-cases/attention.js';
import { ManageStations } from '../application/use-cases/manage-stations.js';
import { PhotoBooth } from '../application/use-cases/photos.js';
import { SalesReport } from '../application/use-cases/sales.js';
import { HandlePaymentNotification } from '../application/use-cases/handle-payment-notification.js';
import { PaymentApplier } from '../application/use-cases/payment-applier.js';
import { RunPreflight } from '../application/use-cases/preflight.js';
import { GetPaymentTrace } from '../application/use-cases/payment-trace.js';
import { GetPaymentDiagnostics } from '../application/use-cases/payment-diagnostics.js';
import { StationLine } from '../application/use-cases/station-line.js';
import { ReconcilePayments } from '../application/use-cases/reconcile-payments.js';
import { GetPurchaseView, ListActivations, ListStations } from '../application/use-cases/views.js';
import { StaticCatalog } from '../infrastructure/catalog/catalog.js';
import { InMemoryEventBus } from '../infrastructure/events/in-memory-event-bus.js';
import {
  openDatabase,
  SqliteActivationRepository,
  SqliteCommandOutbox,
  SqlitePaymentLedger,
  SqlitePaymentTrace,
  SqlitePhotoStore,
  SqliteStationRepository,
  SqlitePurchaseRepository,
  SqliteUnitOfWork,
  SqliteWebhookInbox,
} from '../infrastructure/persistence/sqlite.js';
import { PeyHttpGateway } from '../infrastructure/pey/pey-http-gateway.js';
import { PeyNotificationReader } from '../infrastructure/pey/pey-notification-reader.js';
import { PeySimulator, type WebhookDelivery } from '../infrastructure/pey/pey-simulator.js';
import { StandardWebhooks } from '../infrastructure/pey/standard-webhooks.js';
import {
  cryptoIds,
  HmacDeviceAuth,
  HmacPhoneFingerprint,
  InMemoryPresence,
  systemClock,
} from '../infrastructure/system/system.js';
import { createHttpApp, type SimulatePayment } from '../presentation/http/app.js';
import type { Logger } from '../presentation/http/logger.js';
import type { AppConfig } from './config.js';

export interface ContainerOverrides {
  /** Cómo entrega el simulador sus webhooks (por defecto, HTTP a este mismo servidor). */
  deliver?: WebhookDelivery;
  /** Pasarela alternativa (pruebas del modo live con un doble). */
  gateway?: PaymentGateway;
  clock?: Clock;
  ids?: IdGenerator;
}

/** Raíz de composición: el único lugar que conoce todas las piezas concretas. */
export function buildContainer(config: AppConfig, logger: Logger, overrides: ContainerOverrides = {}) {
  const db = openDatabase(config.databasePath);
  const clock = overrides.clock ?? systemClock;
  const ids = overrides.ids ?? cryptoIds;
  const signer = new StandardWebhooks(config.peyWebhookSecret);
  const bus = new InMemoryEventBus((err) => {
    logger.error({ err }, 'oyente de eventos falló');
  });
  const catalog = new SqliteStationRepository(db);
  const presence = new InMemoryPresence();
  const deviceAuth = new HmacDeviceAuth(config.deviceSecret);

  const purchases = new SqlitePurchaseRepository(db);
  const activations = new SqliteActivationRepository(db);
  const outbox = new SqliteCommandOutbox(db);
  const uow = new SqliteUnitOfWork(db);
  const inbox = new SqliteWebhookInbox(db);
  // Rayos X (ADR 0014): cada hecho del dominio queda en el diario de su compra, después del commit.
  const trace = new SqlitePaymentTrace(db);
  bus.subscribe((event) => {
    const { type, purchaseId, occurredAt, stationId: _s, ...data } = event;
    trace.record({ purchaseId, at: occurredAt, step: type, data });
  });
  // El catálogo vive en la base (lo edita el operador); la primera vez se siembra con el de la demo
  // o con STATIONS_FILE.
  catalog.seedIfEmpty(StaticCatalog.load(config.stationsFile).list());
  const photos = new PhotoBooth({
    activations,
    photos: new SqlitePhotoStore(db),
    publisher: bus,
    clock,
    retentionHours: config.photoRetentionHours,
  });

  const deliver: WebhookDelivery =
    overrides.deliver ??
    (async (body, headers) => {
      const res = await fetch(`http://127.0.0.1:${config.port}/webhooks/pey`, {
        method: 'POST',
        body,
        headers,
      });
      return { status: res.status };
    });

  const simulator =
    config.peyMode === 'simulator' && !overrides.gateway
      ? new PeySimulator(signer, deliver, () => clock.now())
      : undefined;
  const gateway: PaymentGateway =
    overrides.gateway ??
    simulator ??
    new PeyHttpGateway({ baseUrl: config.peyBaseUrl, apiKey: config.peyApiKey });

  const line = new StationLine({ catalog, activations, outbox, ids, clock, uow, publisher: bus });
  const applier = new PaymentApplier({
    line,
    purchases,
    activations,
    outbox,
    ledger: new SqlitePaymentLedger(db),
    ids,
    clock,
  });
  const handleNotification = new HandlePaymentNotification({
    reader: new PeyNotificationReader(signer, () => clock.now()),
    gateway,
    purchases,
    inbox,
    uow,
    publisher: bus,
    applier,
    trace,
    clock,
    confirmWithProvider: config.confirmTransactions,
  });
  const diagnostics = new GetPaymentDiagnostics(inbox);
  const reconcile = new ReconcilePayments({
    gateway,
    purchases,
    uow,
    publisher: bus,
    applier,
    clock,
    trace,
    graceSeconds: config.reconcileGraceSeconds,
    onError: (purchase, err) => {
      logger.warn({ err, purchaseId: purchase.id }, 'conciliación: no se pudo consultar a Pey');
    },
  });
  const runReconcile = async () => {
    const result = await reconcile.execute();
    diagnostics.recordReconcile(clock.now(), result);
    if (result.applied > 0) logger.info(result, 'conciliación aplicó pagos que no llegaron por webhook');
    return result;
  };

  const simulate: SimulatePayment | undefined = simulator
    ? async ({ purchaseId, amount, deliveries }) => {
        const purchase = purchases.findById(purchaseId);
        const ref = purchase?.providerRef.codiQrId ?? purchase?.providerRef.transactionId;
        if (!ref) throw new Error('Compra desconocida');
        return simulator.pay({
          ref,
          ...(amount === undefined ? {} : { amount }),
          ...(deliveries === undefined ? {} : { deliveries }),
        });
      }
    : undefined;

  const app = createHttpApp({
    listStations: new ListStations(catalog, presence, line),
    createPurchase: new CreatePurchase({
      catalog,
      purchases,
      activations,
      presence,
      gateway,
      ids,
      clock,
      config: {
        expiresInSeconds: config.paymentExpirationSeconds,
        requireOnlineDevice: config.requireOnlineDevice,
        maxPurchasesPerMinute: config.maxPurchasesPerMinute,
        maxPushPerPhone: config.maxPushPerPhone,
        phoneWindowMinutes: config.phoneWindowMinutes,
      },
      line,
      phones: new HmacPhoneFingerprint(config.deviceSecret),
      trace,
    }),
    getPurchaseView: new GetPurchaseView(
      catalog,
      purchases,
      activations,
      clock,
      (id) => photos.hasPhoto(id),
      line,
      (a) => {
        const since = outbox.oldestPendingFor(a.id);
        return since !== null && clock.now().getTime() - since.getTime() > config.stuckAfterSeconds * 1000;
      },
    ),
    listActivations: new ListActivations(activations, clock),
    handleNotification,
    reconcile: runReconcile,
    diagnostics,
    paymentTrace: new GetPaymentTrace({ purchases, catalog, trace }),
    preflight: new RunPreflight({
      // Solo la forma de los secretos, nunca su valor.
      config: {
        mode: config.peyMode,
        hasApiKey: config.peyApiKey.length > 0,
        webhookSecretLooksValid: config.peyWebhookSecret.startsWith('whsec_'),
        publicBaseUrl: config.publicBaseUrl,
        confirmTransactions: config.confirmTransactions,
      },
      gateway,
      catalog,
      presence,
      diagnostics,
      clock,
    }),
    device: new DeviceProtocol({
      catalog,
      auth: deviceAuth,
      activations,
      outbox,
      uow,
      publisher: bus,
      clock,
      line,
    }),
    photos,
    manageStations: new ManageStations(catalog, ids),
    attention: new AttendFailures({
      catalog,
      activations,
      purchases,
      presence,
      uow,
      publisher: bus,
      clock,
      line,
      outbox,
      stuckAfterSeconds: config.stuckAfterSeconds,
    }),
    sales: new SalesReport(catalog, purchases, activations),
    presence,
    deviceTokenFor: (stationId) => deviceAuth.tokenFor(stationId),
    events: bus,
    adminToken: config.adminToken,
    limits: {
      purchasesPerClientPerMinute: config.maxPurchasesPerClientPerMinute,
      adminFailures: config.maxAdminFailures,
    },
    publicBaseUrl: config.publicBaseUrl,
    logger,
    ...(simulate ? { simulate } : {}),
    ...(config.webDist ? { staticDir: config.webDist } : {}),
  });

  // Retención del diario de rayos X (ADR 0017): el diario explica, no es la fuente de verdad.
  const purgeTrace = () =>
    trace.purgeBefore(new Date(clock.now().getTime() - config.traceRetentionDays * 86_400_000));

  return {
    app,
    db,
    bus,
    signer,
    simulator,
    deviceAuth,
    catalog,
    photos,
    line,
    purgeTrace,
    reconcile: runReconcile,
  };
}
