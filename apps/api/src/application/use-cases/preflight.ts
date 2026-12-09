import { PaymentProviderError } from '../errors.js';
import type { DevicePresence, PaymentGateway, StationCatalog } from '../ports.js';
import type { GetPaymentDiagnostics } from './payment-diagnostics.js';

/**
 * Lo que la revisión puede saber de la configuración SIN ver ningún secreto: solo si existen y su forma.
 * Lo arma main/ a partir del entorno.
 */
export interface PreflightConfig {
  mode: 'live' | 'simulator';
  hasApiKey: boolean;
  /** El secreto del webhook existe y empieza con whsec_ (formato de Standard Webhooks). */
  webhookSecretLooksValid: boolean;
  publicBaseUrl: string;
  confirmTransactions: boolean;
}

export type CheckStatus = 'ok' | 'warn' | 'bad' | 'info';

export interface PreflightCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface PreflightReport {
  mode: 'live' | 'simulator';
  /** Lo que hay que pegar en portal.pey.mx → Webhooks. */
  webhookUrl: string;
  /** Ningún «bad»: se puede hacer la prueba de $1. */
  ready: boolean;
  checks: PreflightCheck[];
}

/** Un id que no existe: si Pey responde 404, la API key pasó la autenticación. */
const PROBE_TRANSACTION = 'prende-preflight-sin-cargo';

/**
 * «Prueba las notificaciones del banco antes de la demo» (iteración 10, ADR 0015): revisa lo que suele
 * fallar el día de la demo, de lo más probable a lo menos, y dice qué hacer con cada cosa.
 */
export class RunPreflight {
  constructor(
    private readonly deps: {
      config: PreflightConfig;
      gateway: PaymentGateway;
      catalog: StationCatalog;
      presence: DevicePresence;
      diagnostics: GetPaymentDiagnostics;
      clock: { now(): Date };
    },
  ) {}

  async execute(): Promise<PreflightReport> {
    const { config } = this.deps;
    const live = config.mode === 'live';
    const webhookUrl = `${config.publicBaseUrl}/webhooks/pey`;
    const checks: PreflightCheck[] = [
      live
        ? { id: 'mode', label: 'Modo', status: 'ok', detail: 'Pey en vivo: los cobros mueven dinero real.' }
        : {
            id: 'mode',
            label: 'Modo',
            status: 'info',
            detail:
              'Simulador: no se mueve dinero. Para la prueba real pon PEY_MODE=live en el .env del servidor.',
          },
      await this.apiKey(live),
      live && !config.webhookSecretLooksValid
        ? {
            id: 'secret',
            label: 'Secreto del webhook',
            status: 'bad',
            detail:
              'PEY_WEBHOOK_SECRET falta o no empieza con whsec_. Cópialo de portal.pey.mx → Webhooks (Signing secret).',
          }
        : {
            id: 'secret',
            label: 'Secreto del webhook',
            status: live ? 'ok' : 'info',
            detail: live ? 'Configurado (whsec_…).' : 'El simulador firma con su propio secreto.',
          },
      this.publicUrl(live, webhookUrl),
      config.confirmTransactions
        ? {
            id: 'confirm',
            label: 'Confirmar cada pago con Pey',
            status: 'ok',
            detail: 'Activado: antes de encender se consulta GET /transaction.',
          }
        : {
            id: 'confirm',
            label: 'Confirmar cada pago con Pey',
            status: 'warn',
            detail: 'Desactivado (PEY_CONFIRM_TRANSACTIONS=false): se confía solo en la firma del aviso.',
          },
      this.signatures(),
      this.machines(),
    ];
    return { mode: config.mode, webhookUrl, ready: !checks.some((c) => c.status === 'bad'), checks };
  }

  private async apiKey(live: boolean): Promise<PreflightCheck> {
    const label = 'API key de Pey';
    if (!live) return { id: 'apikey', label, status: 'info', detail: 'El simulador no la usa.' };
    if (!this.deps.config.hasApiKey) {
      return {
        id: 'apikey',
        label,
        status: 'bad',
        detail: 'PEY_API_KEY está vacía en el .env del servidor.',
      };
    }
    try {
      await this.deps.gateway.getTransaction(PROBE_TRANSACTION);
      return { id: 'apikey', label, status: 'ok', detail: 'Pey la aceptó (consulta de prueba, sin cargo).' };
    } catch (error) {
      if (error instanceof PaymentProviderError && (error.status === 401 || error.status === 403)) {
        return {
          id: 'apikey',
          label,
          status: 'bad',
          detail: 'Pey la rechazó. Revisa que sea la API key de Prende (no la de Arranca) y que esté activa.',
        };
      }
      if (error instanceof PaymentProviderError && (error.status === 400 || error.status === 422)) {
        return {
          id: 'apikey',
          label,
          status: 'ok',
          detail: 'Pey la aceptó (consulta de prueba, sin cargo).',
        };
      }
      return {
        id: 'apikey',
        label,
        status: 'warn',
        detail: `No se pudo comprobar: ${error instanceof Error ? error.message : 'error desconocido'}.`,
      };
    }
  }

  private publicUrl(live: boolean, webhookUrl: string): PreflightCheck {
    const url = this.deps.config.publicBaseUrl;
    const reachable = url.startsWith('https://') && !/localhost|127\.0\.0\.1/.test(url);
    if (!reachable) {
      return {
        id: 'url',
        label: 'Dirección pública',
        status: live ? 'bad' : 'info',
        detail: `PUBLIC_BASE_URL es ${url}: Pey no puede avisar ahí. Usa la dirección del túnel (https://…).`,
      };
    }
    return {
      id: 'url',
      label: 'Dirección pública',
      status: 'ok',
      detail: `En portal.pey.mx → Webhooks la URL debe ser exactamente ${webhookUrl}`,
    };
  }

  private signatures(): PreflightCheck {
    const hourAgo = this.deps.clock.now().getTime() - 3_600_000;
    const recent = this.deps.diagnostics.execute().rejected.filter((r) => Date.parse(r.at) > hourAgo);
    if (recent.length === 0) {
      return {
        id: 'signatures',
        label: 'Avisos rechazados',
        status: 'ok',
        detail: 'Ningún aviso con firma inválida en la última hora.',
      };
    }
    const clockSkew = recent.some((r) => r.reason.includes('ventana de tiempo'));
    return {
      id: 'signatures',
      label: 'Avisos rechazados',
      status: 'bad',
      detail: clockSkew
        ? `${recent.length} aviso(s) con la hora fuera de la ventana: revisa el reloj del servidor (NTP).`
        : `${recent.length} aviso(s) con firma inválida: PEY_WEBHOOK_SECRET no coincide con el del webhook en Pey.`,
    };
  }

  private machines(): PreflightCheck {
    const stations = this.deps.catalog.list().filter((s) => !s.paused);
    const online = stations.filter((s) => this.deps.presence.isOnline(s.id));
    const passOnly = stations.some((s) => s.kind === 'session');
    return online.length > 0 || passOnly
      ? {
          id: 'machines',
          label: 'Máquinas',
          status: 'ok',
          detail:
            online.length > 0
              ? `${online.length} conectada(s): ${online.map((s) => s.name).join(', ')}.`
              : 'Ninguna conectada, pero el acceso por sesión no necesita máquina para la prueba.',
        }
      : {
          id: 'machines',
          label: 'Máquinas',
          status: 'warn',
          detail:
            'Ninguna conectada: conecta un celular como máquina o haz la prueba con un acceso por sesión.',
        };
  }
}
