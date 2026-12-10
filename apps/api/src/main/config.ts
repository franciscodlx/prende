import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { z } from 'zod';

const boolish = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const schema = z
  .object({
    PEY_MODE: z.enum(['simulator', 'live']).default('simulator'),
    PEY_API_KEY: z.string().optional(),
    PEY_WEBHOOK_SECRET: z.string().optional(),
    PEY_BASE_URL: z.url().default('https://api.pey.mx'),
    PEY_CONFIRM_TRANSACTIONS: boolish.default(true),
    PORT: z.coerce.number().int().min(1).max(65_535).default(7260),
    PUBLIC_BASE_URL: z.url().default('http://localhost:7260'),
    ADMIN_TOKEN: z.string().optional(),
    DEVICE_SECRET: z.string().optional(),
    DATABASE_PATH: z.string().default('.data/prende.db'),
    STATIONS_FILE: z.string().optional(),
    PAYMENT_EXPIRATION_SECONDS: z.coerce.number().int().min(360).default(600),
    REQUIRE_ONLINE_DEVICE: boolish.default(true),
    // Una orden sin confirmar por más de esto aparece en «Requieren atención» (ADR 0016).
    STUCK_AFTER_SECONDS: z.coerce.number().int().min(10).default(60),
    MAX_PURCHASES_PER_MINUTE: z.coerce.number().int().min(1).default(12),
    // Anti-abuso (iteración 8, ADR 0013).
    MAX_PURCHASES_PER_CLIENT_PER_MINUTE: z.coerce.number().int().min(1).default(10),
    MAX_PUSH_PER_PHONE: z.coerce.number().int().min(1).default(3),
    PHONE_WINDOW_MINUTES: z.coerce.number().int().min(1).default(10),
    MAX_ADMIN_FAILURES: z.coerce.number().int().min(1).default(10),
    // 0 desactiva la conciliación periódica (sigue disponible «Conciliar ahora»).
    RECONCILE_INTERVAL_SECONDS: z.coerce.number().int().min(0).default(20),
    RECONCILE_GRACE_SECONDS: z.coerce.number().int().min(0).default(600),
    PHOTO_RETENTION_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    // Días que se guarda el diario de rayos X de cada compra (ADR 0017).
    TRACE_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    LOG_PRETTY: boolish.default(false),
    WEB_DIST: z.string().optional(),
    NODE_ENV: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    // Publicado (imagen Docker = production) o con dinero real: nada de secretos de desarrollo,
    // aunque sea simulador. Con los de desarrollo cualquiera sería operador o máquina.
    if (env.PEY_MODE === 'live' || env.NODE_ENV === 'production') {
      for (const key of ['ADMIN_TOKEN', 'DEVICE_SECRET'] as const) {
        if ((env[key]?.length ?? 0) < 16) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'mínimo 16 caracteres en producción o en modo live',
          });
        }
      }
    }
    if (env.PEY_MODE !== 'live') return;
    if (!env.PEY_API_KEY)
      ctx.addIssue({ code: 'custom', path: ['PEY_API_KEY'], message: 'requerida en modo live' });
    if (!env.PEY_WEBHOOK_SECRET?.startsWith('whsec_')) {
      ctx.addIssue({
        code: 'custom',
        path: ['PEY_WEBHOOK_SECRET'],
        message: 'requerido en modo live (whsec_...)',
      });
    }
  });

export interface AppConfig {
  peyMode: 'simulator' | 'live';
  peyApiKey: string;
  peyWebhookSecret: string;
  peyBaseUrl: string;
  confirmTransactions: boolean;
  port: number;
  publicBaseUrl: string;
  adminToken: string;
  deviceSecret: string;
  databasePath: string;
  stationsFile?: string;
  paymentExpirationSeconds: number;
  requireOnlineDevice: boolean;
  stuckAfterSeconds: number;
  maxPurchasesPerMinute: number;
  maxPurchasesPerClientPerMinute: number;
  maxPushPerPhone: number;
  phoneWindowMinutes: number;
  /** Tokens del operador equivocados por cliente cada 15 min. */
  maxAdminFailures: number;
  reconcileIntervalSeconds: number;
  reconcileGraceSeconds: number;
  photoRetentionHours: number;
  traceRetentionDays: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  logPretty: boolean;
  webDist?: string;
  /** true si el operador entra con el token público de desarrollo. */
  usingDevAdminToken: boolean;
}

/** Secretos fijos y públicos SOLO para el simulador: así los tokens de máquina no cambian al reiniciar. */
export const DEV_ADMIN_TOKEN = 'dev-admin-token-prende';
export const DEV_DEVICE_SECRET = 'dev-device-secret-prende';

/**
 * Lee y valida el entorno. En simulador local usa secretos de desarrollo si faltan; nunca en live
 * ni con NODE_ENV=production.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const blankToUndefined = Object.fromEntries(
    Object.entries(env).map(([k, v]) => [k, v === '' ? undefined : v]),
  );
  const e = schema.parse(blankToUndefined);
  return {
    peyMode: e.PEY_MODE,
    peyApiKey: e.PEY_API_KEY ?? '',
    peyWebhookSecret: e.PEY_WEBHOOK_SECRET ?? `whsec_${randomBytes(24).toString('base64')}`,
    peyBaseUrl: e.PEY_BASE_URL.replace(/\/$/, ''),
    confirmTransactions: e.PEY_CONFIRM_TRANSACTIONS,
    port: e.PORT,
    publicBaseUrl: e.PUBLIC_BASE_URL.replace(/\/$/, ''),
    adminToken: e.ADMIN_TOKEN ?? DEV_ADMIN_TOKEN,
    deviceSecret: e.DEVICE_SECRET ?? DEV_DEVICE_SECRET,
    databasePath: e.DATABASE_PATH,
    ...(e.STATIONS_FILE ? { stationsFile: resolve(e.STATIONS_FILE) } : {}),
    paymentExpirationSeconds: e.PAYMENT_EXPIRATION_SECONDS,
    requireOnlineDevice: e.REQUIRE_ONLINE_DEVICE,
    stuckAfterSeconds: e.STUCK_AFTER_SECONDS,
    maxPurchasesPerMinute: e.MAX_PURCHASES_PER_MINUTE,
    maxPurchasesPerClientPerMinute: e.MAX_PURCHASES_PER_CLIENT_PER_MINUTE,
    maxPushPerPhone: e.MAX_PUSH_PER_PHONE,
    phoneWindowMinutes: e.PHONE_WINDOW_MINUTES,
    maxAdminFailures: e.MAX_ADMIN_FAILURES,
    reconcileIntervalSeconds: e.RECONCILE_INTERVAL_SECONDS,
    reconcileGraceSeconds: e.RECONCILE_GRACE_SECONDS,
    photoRetentionHours: e.PHOTO_RETENTION_HOURS,
    traceRetentionDays: e.TRACE_RETENTION_DAYS,
    logLevel: e.LOG_LEVEL,
    logPretty: e.LOG_PRETTY,
    ...(e.WEB_DIST ? { webDist: resolve(e.WEB_DIST) } : {}),
    usingDevAdminToken: e.ADMIN_TOKEN === undefined,
  };
}
