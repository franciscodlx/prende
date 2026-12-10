/** Cliente HTTP de la API de Prende. Las páginas solo hablan con el servidor a través de aquí. */

export type Kind = 'print' | 'photo' | 'time' | 'locker' | 'session';
export type Channel = 'CODI_QR' | 'CODI_PUSH';

export interface OfferView {
  id: string;
  label: string;
  price: number;
  priceText: string;
  quantity: number;
  grantText: string;
}

export interface StationView {
  id: string;
  name: string;
  kind: Kind;
  place: string;
  mode: 'push' | 'pass';
  online: boolean;
  paused: boolean;
  line: LineInfo | null;
  offers: OfferView[];
}

export interface StationInput {
  name: string;
  kind: Kind;
  place: string;
  offers: { id?: string; label: string; price: number; quantity: number }[];
}

export interface SalesRow {
  stationId: string;
  name: string;
  sales: number;
  revenue: number;
  revenueText: string;
  failed: number;
  resolved: number;
  underpaid: number;
  underpaidAmount: number;
}

export interface SalesReportView {
  from: string;
  to: string;
  rows: SalesRow[];
  total: Omit<SalesRow, 'stationId' | 'name'>;
}

export type ActivationStatus = 'WAITING' | 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';

/** Máquinas de una persona a la vez (lavadora): ocupación y fila, sin datos de nadie. */
export interface LineInfo {
  busy: boolean;
  freeAt: string | null;
  waiting: number;
  full: boolean;
}

export interface ActivationView {
  id: string;
  purchaseId: string;
  stationId: string;
  kind: Kind;
  status: ActivationStatus;
  grantText: string;
  accessCode: string | null;
  remaining: number | null;
  startedAt: string | null;
  endsAt: string | null;
  remainingSeconds: number | null;
  finishedAt: string | null;
  detail: string | null;
  canExtend: boolean;
  attempts: number;
  resolution: { note: string; at: string } | null;
  /** En fila: lugar (1 = la siguiente) y hora estimada en que enciende. */
  line: { position: number; startsAt: string } | null;
  /** La máquina no ha confirmado la orden en el tiempo esperado. */
  stuck: boolean;
}

/** Rayos X de una compra (ADR 0014). */
export interface TraceView {
  purchase: {
    id: string;
    numRef: string;
    stationName: string;
    offerLabel: string;
    amountText: string;
    status: string;
  };
  summary: {
    deliveries: number;
    blocked: number;
    commands: number;
    starts: number;
    bankToServerMs: number | null;
  };
  lines: {
    at: string;
    title: string;
    detail: string;
    barrier: string | null;
    tone: 'ok' | 'blocked' | 'bad' | 'info';
  }[];
}

export interface AttentionItem {
  /** failed: la máquina reportó falla · stuck: no ha confirmado la orden (ADR 0016). */
  reason: 'failed' | 'stuck';
  waitingSince: string | null;
  activationId: string;
  purchaseId: string;
  stationId: string;
  stationName: string;
  kind: Kind;
  grantText: string;
  paid: number;
  paidText: string;
  numRef: string;
  failedAt: string | null;
  detail: string | null;
  attempts: number;
  canRetry: boolean;
  stationOnline: boolean;
}

export interface PurchaseView {
  id: string;
  station: { id: string; name: string; kind: Kind; place: string };
  offerLabel: string;
  grantText: string;
  amount: number;
  amountText: string;
  channel: Channel;
  numRef: string;
  qrString: string | null;
  phoneMasked: string | null;
  status: 'AWAITING_PAYMENT' | 'PAID' | 'UNDERPAID';
  expired: boolean;
  expiresAt: string;
  paidAt: string | null;
  extendsActivationId: string | null;
  activation: ActivationView | null;
  photoUrl: string | null;
}

export interface ServerInfo {
  ok: boolean;
  mode: 'simulator' | 'live';
}

export interface PaymentDiagnostics {
  mode: 'simulator' | 'live';
  deliveries: { deliveryId: string; eventType: string; outcome: string; receivedAt: string }[];
  lastReconcile: { at: string; checked: number; applied: number; failed: number } | null;
  /** Avisos que llegaron con firma inválida (los más recientes primero). */
  rejected: { at: string; reason: string }[];
}

/** Revisión previa a la prueba de $1 (ADR 0015): nunca trae valores de secretos. */
export interface PreflightReport {
  mode: 'live' | 'simulator';
  webhookUrl: string;
  ready: boolean;
  checks: { id: string; label: string; status: 'ok' | 'warn' | 'bad' | 'info'; detail: string }[];
}

/** Orden tal como llega a la máquina por el stream. */
export interface MachineCommand {
  id: string;
  activationId: string;
  action: 'activate' | 'extend';
  kind: Kind;
  label: string;
  grant: { quantity: number; unit: string };
  endsAt: string | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const TOKEN_KEY = 'prende.adminToken';

export const session = {
  token: (): string | null => sessionStorage.getItem(TOKEN_KEY),
  save: (token: string) => {
    sessionStorage.setItem(TOKEN_KEY, token);
  },
  clear: () => {
    sessionStorage.removeItem(TOKEN_KEY);
  },
};

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown; admin?: boolean; bearer?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const token = init.bearer ?? (init.admin ? session.token() : null);
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(path, {
    method: init.method ?? 'GET',
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => null)) as { error?: { message?: string; type?: string } } | null;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      json?.error?.type ?? 'ERROR',
      json?.error?.message ?? 'No pudimos completar la operación',
    );
  }
  return json as T;
}

const enc = encodeURIComponent;

export const api = {
  info: () => request<ServerInfo>('/healthz'),
  stations: () => request<{ stations: StationView[] }>('/api/stations'),
  station: (id: string) => request<StationView>(`/api/stations/${enc(id)}`),
  buy: (input: {
    stationId: string;
    offerId: string;
    channel: 'qr' | 'push';
    phone?: string;
    extendsActivationId?: string;
  }) =>
    request<{ purchase: PurchaseView; receiptUrl: string }>('/api/purchases', {
      method: 'POST',
      body: input,
    }),
  purchase: (id: string) => request<PurchaseView>(`/api/purchases/${enc(id)}`),
  purchaseStreamUrl: (id: string) => `/api/purchases/${enc(id)}/stream`,
  simulatePayment: (purchaseId: string) =>
    request<{ statuses: number[] }>('/dev/pey/simulate', { method: 'POST', body: { purchaseId } }),

  // Operador
  activations: () => request<{ activations: ActivationView[] }>('/api/admin/activations', { admin: true }),
  deviceLink: (stationId: string) =>
    request<{ stationId: string; token: string; deviceUrl: string }>(
      `/api/admin/stations/${enc(stationId)}/device`,
      {
        admin: true,
      },
    ),
  createStation: (input: StationInput) =>
    request<StationView>('/api/admin/stations', { method: 'POST', admin: true, body: input }),
  updateStation: (id: string, input: StationInput) =>
    request<StationView>(`/api/admin/stations/${enc(id)}`, { method: 'PUT', admin: true, body: input }),
  pauseStation: (id: string, paused: boolean) =>
    request<StationView>(`/api/admin/stations/${enc(id)}/pause`, {
      method: 'POST',
      admin: true,
      body: { paused },
    }),
  attention: () => request<{ items: AttentionItem[] }>('/api/admin/attention', { admin: true }),
  trace: (ref: string) => request<TraceView>(`/api/admin/trace/${enc(ref)}`, { admin: true }),
  giveUpActivation: (id: string) =>
    request<undefined>(`/api/admin/activations/${enc(id)}/give-up`, { method: 'POST', admin: true }),
  retryActivation: (id: string) =>
    request<undefined>(`/api/admin/activations/${enc(id)}/retry`, { method: 'POST', admin: true }),
  resolveActivation: (id: string, note: string) =>
    request<undefined>(`/api/admin/activations/${enc(id)}/resolve`, {
      method: 'POST',
      admin: true,
      body: { note },
    }),
  sales: (from: string, to: string) =>
    request<SalesReportView>(`/api/admin/sales?from=${enc(from)}&to=${enc(to)}`, { admin: true }),
  /** Stream del operador con boleto de un solo uso: el token nunca va en la URL (ADR 0017). */
  operatorStream: async () => {
    const { ticket } = await request<{ ticket: string }>('/api/admin/stream-ticket', {
      method: 'POST',
      admin: true,
    });
    return `/api/admin/stream?ticket=${enc(ticket)}`;
  },
  paymentDiagnostics: () => request<PaymentDiagnostics>('/api/ops/payments', { admin: true }),
  preflight: () => request<PreflightReport>('/api/admin/preflight', { admin: true }),
  reconcile: () =>
    request<{ checked: number; applied: number; failed: number }>('/api/ops/reconcile', {
      method: 'POST',
      admin: true,
    }),

  // Máquina (token de su estación)
  /** Stream de la máquina con boleto de un solo uso, pedido con su token en el encabezado (ADR 0017). */
  machineStream: (stationId: string, token: string) => async () => {
    const { ticket } = await request<{ ticket: string }>(`/api/devices/${enc(stationId)}/stream-ticket`, {
      method: 'POST',
      bearer: token,
    });
    return `/api/devices/${enc(stationId)}/stream?ticket=${enc(ticket)}`;
  },
  ack: (stationId: string, token: string, commandId: string, result: 'ok' | 'failed', detail?: string) =>
    request<{ duplicate: boolean }>(`/api/devices/${enc(stationId)}/commands/${enc(commandId)}/ack`, {
      method: 'POST',
      bearer: token,
      body: detail ? { result, detail } : { result },
    }),
  report: (stationId: string, token: string, activationId: string, outcome: 'done' | 'failed') =>
    request<undefined>(`/api/devices/${enc(stationId)}/activations/${enc(activationId)}/report`, {
      method: 'POST',
      bearer: token,
      body: { outcome },
    }),
  reportFailed: (stationId: string, token: string, activationId: string, detail: string) =>
    request<undefined>(`/api/devices/${enc(stationId)}/activations/${enc(activationId)}/report`, {
      method: 'POST',
      bearer: token,
      body: { outcome: 'failed', detail },
    }),
  /** La cabina sube la tira (JPEG crudo, no JSON). */
  uploadPhoto: async (stationId: string, token: string, activationId: string, photo: Blob) => {
    const res = await fetch(`/api/devices/${enc(stationId)}/activations/${enc(activationId)}/photo`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/jpeg' },
      body: photo,
    });
    if (!res.ok) {
      const json = (await res.json().catch(() => null)) as {
        error?: { message?: string; type?: string };
      } | null;
      throw new ApiError(
        res.status,
        json?.error?.type ?? 'ERROR',
        json?.error?.message ?? 'No se pudo subir la foto',
      );
    }
  },
  redeem: (stationId: string, token: string, code: string) =>
    request<{ remaining: number }>(`/api/devices/${enc(stationId)}/redeem`, {
      method: 'POST',
      bearer: token,
      body: { code },
    }),
};
