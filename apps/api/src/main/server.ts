import { pino } from 'pino';
import { DEV_ADMIN_TOKEN, loadConfig } from './config.js';
import { buildContainer } from './container.js';

const config = loadConfig();
const logger = pino({
  level: config.logLevel,
  ...(config.logPretty ? { transport: { target: 'pino-pretty' } } : {}),
  redact: [
    'req.headers.authorization',
    '*.apiKey',
    '*.peyApiKey',
    '*.peyWebhookSecret',
    '*.adminToken',
    '*.token',
  ],
});

const { app, db, reconcile } = buildContainer(config, logger);

// Red de seguridad del webhook (ADR 0005): pregunta a Pey por las compras pendientes.
const reconcileTimer =
  config.reconcileIntervalSeconds > 0
    ? setInterval(() => {
        reconcile().catch((err: unknown) => {
          logger.error({ err }, 'conciliación falló');
        });
      }, config.reconcileIntervalSeconds * 1000)
    : undefined;

const server = app.listen(config.port, () => {
  logger.info(
    {
      port: config.port,
      mode: config.peyMode,
      publicBaseUrl: config.publicBaseUrl,
      confirm: config.confirmTransactions,
    },
    `Prende escuchando en http://localhost:${config.port}`,
  );
  if (config.peyMode === 'simulator') {
    logger.warn(
      `Modo SIMULADOR: no se mueve dinero real. Token del operador de desarrollo: ${DEV_ADMIN_TOKEN}`,
    );
  }
});

function shutdown(signal: string) {
  logger.info({ signal }, 'apagando');
  clearInterval(reconcileTimer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  // Los streams SSE mantienen conexiones abiertas: se cortan para no esperar al timeout.
  server.closeAllConnections();
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  shutdown('SIGINT');
});
