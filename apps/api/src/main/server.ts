import { pino } from 'pino';
import { z } from 'zod';
import { type AppConfig, DEV_ADMIN_TOKEN, loadConfig } from './config.js';
import { buildContainer } from './container.js';

function configOrExit(): AppConfig {
  try {
    return loadConfig();
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    // Solo nombres de variables y reglas: nunca valores.
    console.error('Prende no arranca: configuración inválida');
    for (const issue of error.issues) console.error(`  · ${issue.path.join('.')}: ${issue.message}`);
    process.exit(78); // EX_CONFIG
  }
}

const config = configOrExit();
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

const { app, db, reconcile, photos, line, purgeTrace } = buildContainer(config, logger);

// Las tiras de la cabina se borran solas (ADR 0009): al arrancar y cada hora.
const purgePhotos = () => {
  const deleted = photos.purgeExpired();
  if (deleted > 0) logger.info({ deleted }, 'tiras de retratos vencidas borradas');
  const lines = purgeTrace();
  if (lines > 0) logger.info({ lines }, 'diario de rayos X vencido borrado');
};
purgePhotos();
const photoTimer = setInterval(purgePhotos, 3_600_000);
photoTimer.unref();

// Fila de las máquinas de una persona a la vez (ADR 0012): si una máquina nunca avisó que terminó,
// pasado el margen la siguiente persona enciende igual.
const lineTimer = setInterval(() => {
  try {
    const released = line.sweep();
    if (released > 0) logger.warn({ released }, 'fila destrabada: una máquina no reportó fin de uso');
  } catch (err) {
    logger.error({ err }, 'barrido de la fila falló');
  }
}, 30_000);
lineTimer.unref();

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
      config.usingDevAdminToken
        ? `Modo SIMULADOR: no se mueve dinero real. Token del operador de desarrollo: ${DEV_ADMIN_TOKEN}`
        : 'Modo SIMULADOR: no se mueve dinero real.',
    );
  }
});

function shutdown(signal: string) {
  logger.info({ signal }, 'apagando');
  clearInterval(reconcileTimer);
  clearInterval(photoTimer);
  clearInterval(lineTimer);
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
