import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import type {
  ActivationRepository,
  CommandOutbox,
  PaymentLedger,
  PaymentTrace,
  PhotoStore,
  PurchaseRepository,
  StationRepository,
  StoredPhoto,
  TraceEntry,
  UnitOfWork,
  WebhookDelivery,
  WebhookInbox,
} from '../../application/ports.js';
import { Activation, type ActivationSnapshot } from '../../domain/activation.js';
import type { DeviceCommand } from '../../domain/device-command.js';
import { Money } from '../../domain/money.js';
import { type PaymentChannel, Purchase, type PurchaseSnapshot } from '../../domain/purchase.js';
import type { GrantUnit, Station, StationKind } from '../../domain/station.js';

type Db = Database.Database;

const MIGRATIONS: readonly string[] = [
  `CREATE TABLE purchases (
     id TEXT PRIMARY KEY,
     station_id TEXT NOT NULL,
     codi_qr_id TEXT UNIQUE,
     provider_tx_id TEXT UNIQUE,
     status TEXT NOT NULL,
     snapshot TEXT NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE INDEX purchases_station ON purchases(station_id, created_at);
   CREATE INDEX purchases_pending ON purchases(status, created_at);
   -- Libro de cargos: la PK sobre el transactionId de Pey es la garantía final de no cumplir dos veces.
   CREATE TABLE payment_ledger (
     transaction_id TEXT PRIMARY KEY,
     purchase_id TEXT NOT NULL REFERENCES purchases(id),
     amount_cents INTEGER NOT NULL,
     channel TEXT NOT NULL,
     recorded_at TEXT NOT NULL
   );
   -- Una activación por compra original.
   CREATE TABLE activations (
     id TEXT PRIMARY KEY,
     purchase_id TEXT NOT NULL UNIQUE REFERENCES purchases(id),
     station_id TEXT NOT NULL,
     status TEXT NOT NULL,
     access_code TEXT,
     snapshot TEXT NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE INDEX activations_pass ON activations(station_id, access_code, status);
   -- Recargas: cada compra extiende como máximo una activación.
   CREATE TABLE activation_purchases (
     purchase_id TEXT PRIMARY KEY REFERENCES purchases(id),
     activation_id TEXT NOT NULL REFERENCES activations(id)
   );
   -- Bandeja de salida hacia las máquinas.
   CREATE TABLE device_commands (
     id TEXT PRIMARY KEY,
     station_id TEXT NOT NULL,
     activation_id TEXT NOT NULL REFERENCES activations(id),
     action TEXT NOT NULL,
     payload TEXT NOT NULL,
     status TEXT NOT NULL,
     created_at TEXT NOT NULL,
     acked_at TEXT
   );
   CREATE INDEX device_commands_pending ON device_commands(station_id, status, created_at);
   CREATE TABLE webhook_inbox (
     delivery_id TEXT PRIMARY KEY,
     event_type TEXT NOT NULL,
     outcome TEXT NOT NULL,
     received_at TEXT NOT NULL
   );`,
  // Iteración 4: tiras de la cabina de retratos (se borran solas, ADR 0009).
  `CREATE TABLE activation_photos (
     activation_id TEXT PRIMARY KEY REFERENCES activations(id),
     bytes BLOB NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE INDEX activation_photos_age ON activation_photos(created_at);`,
  // Iteración 5: catálogo editable por el operador (ADR 0010). Se siembra si está vacío.
  `CREATE TABLE stations (
     id TEXT PRIMARY KEY,
     snapshot TEXT NOT NULL,
     position INTEGER NOT NULL,
     updated_at TEXT NOT NULL
   );`,
  // Iteración 8: tope de cobros por notificación a un mismo celular (por su huella, nunca el número).
  `CREATE INDEX purchases_phone ON purchases(json_extract(snapshot, '$.phoneKey'), created_at);`,
  // Iteración 9: rayos X de cada compra (ADR 0014) y búsqueda por referencia.
  `CREATE TABLE purchase_trace (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     purchase_id TEXT NOT NULL,
     at TEXT NOT NULL,
     step TEXT NOT NULL,
     data TEXT NOT NULL
   );
   CREATE INDEX purchase_trace_purchase ON purchase_trace(purchase_id, id);
   CREATE INDEX purchases_num_ref ON purchases(json_extract(snapshot, '$.numRef'), created_at);`,
];

export function openDatabase(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  MIGRATIONS.slice(current).forEach((sql, i) => {
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${current + i + 1}`);
    })();
  });
}

export class SqliteUnitOfWork implements UnitOfWork {
  constructor(private readonly db: Db) {}

  run<T>(work: () => T): T {
    // IMMEDIATE: toma el candado de escritura al empezar; dos webhooks no se intercalan.
    return this.db.transaction(work).immediate();
  }
}

interface SnapshotRow {
  snapshot: string;
}

const toPurchase = (row: SnapshotRow | undefined): Purchase | null =>
  row ? Purchase.fromSnapshot(JSON.parse(row.snapshot) as PurchaseSnapshot) : null;

export class SqlitePurchaseRepository implements PurchaseRepository {
  constructor(private readonly db: Db) {}

  save(purchase: Purchase): void {
    const s = purchase.toSnapshot();
    this.db
      .prepare(
        `INSERT INTO purchases (id, station_id, codi_qr_id, provider_tx_id, status, snapshot, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, snapshot = excluded.snapshot`,
      )
      .run(
        s.id,
        s.stationId,
        s.providerRef.codiQrId ?? null,
        s.providerRef.transactionId ?? null,
        s.status,
        JSON.stringify(s),
        s.createdAt,
      );
  }

  findById(id: string): Purchase | null {
    return toPurchase(this.db.prepare('SELECT snapshot FROM purchases WHERE id = ?').get(id) as SnapshotRow);
  }

  findByCodiQrId(codiQrId: string): Purchase | null {
    return toPurchase(
      this.db.prepare('SELECT snapshot FROM purchases WHERE codi_qr_id = ?').get(codiQrId) as SnapshotRow,
    );
  }

  findByProviderTransactionId(transactionId: string): Purchase | null {
    return toPurchase(
      this.db
        .prepare('SELECT snapshot FROM purchases WHERE provider_tx_id = ?')
        .get(transactionId) as SnapshotRow,
    );
  }

  listPendingSince(cutoff: Date): Purchase[] {
    const rows = this.db
      .prepare(
        `SELECT snapshot FROM purchases
         WHERE status = 'AWAITING_PAYMENT' AND json_extract(snapshot, '$.expiresAt') >= ?
         ORDER BY created_at`,
      )
      .all(cutoff.toISOString()) as SnapshotRow[];
    return rows.flatMap((row) => toPurchase(row) ?? []);
  }

  listSettledBetween(from: Date, to: Date): Purchase[] {
    const rows = this.db
      .prepare(
        `SELECT snapshot FROM purchases
         WHERE status IN ('PAID', 'UNDERPAID')
           AND json_extract(snapshot, '$.paidAt') >= ? AND json_extract(snapshot, '$.paidAt') < ?
         ORDER BY json_extract(snapshot, '$.paidAt')`,
      )
      .all(from.toISOString(), to.toISOString()) as SnapshotRow[];
    return rows.flatMap((row) => toPurchase(row) ?? []);
  }

  countSince(stationId: string, since: Date): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM purchases WHERE station_id = ? AND created_at >= ?')
      .get(stationId, since.toISOString()) as { n: number };
    return row.n;
  }

  findByNumRef(numRef: string): Purchase | null {
    return toPurchase(
      this.db
        .prepare(
          `SELECT snapshot FROM purchases WHERE json_extract(snapshot, '$.numRef') = ?
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(numRef) as SnapshotRow | undefined,
    );
  }

  countPushToPhoneSince(phoneKey: string, since: Date): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM purchases
         WHERE json_extract(snapshot, '$.phoneKey') = ? AND created_at >= ?`,
      )
      .get(phoneKey, since.toISOString()) as { n: number };
    return row.n;
  }
}

const toActivation = (row: SnapshotRow | undefined): Activation | null =>
  row ? Activation.fromSnapshot(JSON.parse(row.snapshot) as ActivationSnapshot) : null;

export class SqliteActivationRepository implements ActivationRepository {
  constructor(private readonly db: Db) {}

  insert(activation: Activation): void {
    const s = activation.toSnapshot();
    this.db
      .prepare(
        `INSERT INTO activations (id, purchase_id, station_id, status, access_code, snapshot, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(s.id, activation.purchaseId, s.stationId, s.status, s.accessCode, JSON.stringify(s), s.createdAt);
  }

  save(activation: Activation): void {
    const s = activation.toSnapshot();
    this.db
      .prepare('UPDATE activations SET status = ?, snapshot = ? WHERE id = ?')
      .run(s.status, JSON.stringify(s), s.id);
    // Las recargas quedan indexadas para encontrar la activación desde su recibo.
    const link = this.db.prepare(
      'INSERT INTO activation_purchases (purchase_id, activation_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
    );
    for (const purchaseId of s.purchaseIds.slice(1)) link.run(purchaseId, s.id);
  }

  findById(id: string): Activation | null {
    return toActivation(
      this.db.prepare('SELECT snapshot FROM activations WHERE id = ?').get(id) as SnapshotRow,
    );
  }

  findByPurchaseId(purchaseId: string): Activation | null {
    return toActivation(
      this.db
        .prepare(
          `SELECT snapshot FROM activations WHERE purchase_id = ?
           UNION ALL
           SELECT a.snapshot FROM activation_purchases ap JOIN activations a ON a.id = ap.activation_id
           WHERE ap.purchase_id = ? LIMIT 1`,
        )
        .get(purchaseId, purchaseId) as SnapshotRow,
    );
  }

  findActivePass(stationId: string, accessCode: string): Activation | null {
    return toActivation(
      this.db
        .prepare(
          `SELECT snapshot FROM activations WHERE station_id = ? AND access_code = ? AND status = 'RUNNING'`,
        )
        .get(stationId, accessCode) as SnapshotRow,
    );
  }

  listNeedingAttention(limit: number): Activation[] {
    const rows = this.db
      .prepare(
        `SELECT snapshot FROM activations
         WHERE status = 'FAILED' AND json_extract(snapshot, '$.resolution') IS NULL
         ORDER BY json_extract(snapshot, '$.finishedAt') LIMIT ?`,
      )
      .all(limit) as SnapshotRow[];
    return rows.flatMap((row) => toActivation(row) ?? []);
  }

  listStuck(before: Date, limit: number): { activation: Activation; since: Date }[] {
    const rows = this.db
      .prepare(
        `SELECT a.snapshot, MIN(c.created_at) AS since FROM activations a
         JOIN device_commands c ON c.activation_id = a.id AND c.status = 'PENDING' AND c.action = 'activate'
         WHERE a.status = 'QUEUED'
         GROUP BY a.id HAVING MIN(c.created_at) < ?
         ORDER BY since LIMIT ?`,
      )
      .all(before.toISOString(), limit) as (SnapshotRow & { since: string })[];
    return rows.flatMap((row) => {
      const activation = toActivation(row);
      return activation ? [{ activation, since: new Date(row.since) }] : [];
    });
  }

  listOpen(stationId: string): Activation[] {
    const rows = this.db
      .prepare(
        `SELECT snapshot FROM activations
         WHERE station_id = ? AND status IN ('WAITING', 'QUEUED', 'RUNNING')
         ORDER BY created_at, rowid`,
      )
      .all(stationId) as SnapshotRow[];
    return rows.flatMap((row) => toActivation(row) ?? []);
  }

  list(limit: number): Activation[] {
    const rows = this.db
      .prepare('SELECT snapshot FROM activations ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(limit) as SnapshotRow[];
    return rows.flatMap((row) => toActivation(row) ?? []);
  }
}

interface CommandRow {
  id: string;
  station_id: string;
  activation_id: string;
  action: DeviceCommand['action'];
  payload: string;
  status: DeviceCommand['status'];
  created_at: string;
  acked_at: string | null;
}

const toCommand = (r: CommandRow): DeviceCommand => ({
  id: r.id,
  stationId: r.station_id,
  activationId: r.activation_id,
  action: r.action,
  payload: JSON.parse(r.payload) as DeviceCommand['payload'],
  status: r.status,
  createdAt: new Date(r.created_at),
  ackedAt: r.acked_at ? new Date(r.acked_at) : null,
});

export class SqliteCommandOutbox implements CommandOutbox {
  constructor(private readonly db: Db) {}

  add(c: DeviceCommand): void {
    this.db
      .prepare(
        `INSERT INTO device_commands (id, station_id, activation_id, action, payload, status, created_at, acked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        c.id,
        c.stationId,
        c.activationId,
        c.action,
        JSON.stringify(c.payload),
        c.status,
        c.createdAt.toISOString(),
        c.ackedAt?.toISOString() ?? null,
      );
  }

  findById(id: string): DeviceCommand | null {
    const row = this.db.prepare('SELECT * FROM device_commands WHERE id = ?').get(id) as
      CommandRow | undefined;
    return row ? toCommand(row) : null;
  }

  pendingFor(stationId: string): DeviceCommand[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM device_commands WHERE station_id = ? AND status = 'PENDING' ORDER BY created_at, rowid`,
      )
      .all(stationId) as CommandRow[];
    return rows.map(toCommand);
  }

  oldestPendingFor(activationId: string): Date | null {
    const row = this.db
      .prepare(
        `SELECT MIN(created_at) AS since FROM device_commands WHERE activation_id = ? AND status = 'PENDING'`,
      )
      .get(activationId) as { since: string | null };
    return row.since ? new Date(row.since) : null;
  }

  cancelPendingFor(activationId: string): number {
    return this.db
      .prepare(
        `UPDATE device_commands SET status = 'CANCELLED' WHERE activation_id = ? AND status = 'PENDING'`,
      )
      .run(activationId).changes;
  }

  markAcked(id: string, at: Date): void {
    this.db
      .prepare(
        `UPDATE device_commands SET status = 'ACKED', acked_at = ? WHERE id = ? AND status = 'PENDING'`,
      )
      .run(at.toISOString(), id);
  }
}

export class SqlitePaymentLedger implements PaymentLedger {
  constructor(private readonly db: Db) {}

  recordOnce(entry: {
    transactionId: string;
    purchaseId: string;
    amount: Money;
    channel: PaymentChannel;
  }): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO payment_ledger (transaction_id, purchase_id, amount_cents, channel, recorded_at)
         VALUES (?, ?, ?, ?, ?) ON CONFLICT(transaction_id) DO NOTHING`,
      )
      .run(
        entry.transactionId,
        entry.purchaseId,
        entry.amount.cents,
        entry.channel,
        new Date().toISOString(),
      );
    return result.changes === 1;
  }
}

export class SqlitePaymentTrace implements PaymentTrace {
  constructor(private readonly db: Db) {}

  record(entry: TraceEntry): void {
    this.db
      .prepare('INSERT INTO purchase_trace (purchase_id, at, step, data) VALUES (?, ?, ?, ?)')
      .run(entry.purchaseId, entry.at.toISOString(), entry.step, JSON.stringify(entry.data));
  }

  purgeBefore(before: Date): number {
    return this.db.prepare('DELETE FROM purchase_trace WHERE at < ?').run(before.toISOString()).changes;
  }

  list(purchaseId: string): TraceEntry[] {
    const rows = this.db
      .prepare('SELECT purchase_id, at, step, data FROM purchase_trace WHERE purchase_id = ? ORDER BY id')
      .all(purchaseId) as { purchase_id: string; at: string; step: string; data: string }[];
    return rows.map((r) => ({
      purchaseId: r.purchase_id,
      at: new Date(r.at),
      step: r.step,
      data: JSON.parse(r.data) as Record<string, unknown>,
    }));
  }
}

export class SqliteWebhookInbox implements WebhookInbox {
  constructor(private readonly db: Db) {}

  has(deliveryId: string): boolean {
    return this.db.prepare('SELECT 1 FROM webhook_inbox WHERE delivery_id = ?').get(deliveryId) !== undefined;
  }

  record(deliveryId: string, eventType: string, outcome: string): void {
    this.db
      .prepare(
        `INSERT INTO webhook_inbox (delivery_id, event_type, outcome, received_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(delivery_id) DO NOTHING`,
      )
      .run(deliveryId, eventType, outcome, new Date().toISOString());
  }

  recent(limit: number): WebhookDelivery[] {
    const rows = this.db
      .prepare(
        'SELECT delivery_id, event_type, outcome, received_at FROM webhook_inbox ORDER BY received_at DESC, rowid DESC LIMIT ?',
      )
      .all(limit) as { delivery_id: string; event_type: string; outcome: string; received_at: string }[];
    return rows.map((r) => ({
      deliveryId: r.delivery_id,
      eventType: r.event_type,
      outcome: r.outcome,
      receivedAt: r.received_at,
    }));
  }
}

export class SqlitePhotoStore implements PhotoStore {
  constructor(private readonly db: Db) {}

  put(activationId: string, bytes: Uint8Array, createdAt: Date): void {
    this.db
      .prepare(
        `INSERT INTO activation_photos (activation_id, bytes, created_at) VALUES (?, ?, ?)
         ON CONFLICT(activation_id) DO UPDATE SET bytes = excluded.bytes, created_at = excluded.created_at`,
      )
      .run(activationId, Buffer.from(bytes), createdAt.toISOString());
  }

  get(activationId: string): StoredPhoto | null {
    const row = this.db
      .prepare('SELECT bytes, created_at FROM activation_photos WHERE activation_id = ?')
      .get(activationId) as { bytes: Buffer; created_at: string } | undefined;
    return row ? { bytes: new Uint8Array(row.bytes), createdAt: new Date(row.created_at) } : null;
  }

  has(activationId: string): boolean {
    return (
      this.db.prepare('SELECT 1 FROM activation_photos WHERE activation_id = ?').get(activationId) !==
      undefined
    );
  }

  deleteOlderThan(cutoff: Date): number {
    return this.db.prepare('DELETE FROM activation_photos WHERE created_at < ?').run(cutoff.toISOString())
      .changes;
  }
}

interface StationRecord {
  id: string;
  name: string;
  kind: StationKind;
  place: string;
  paused: boolean;
  offers: { id: string; label: string; priceCents: number; quantity: number; unit: GrantUnit }[];
}

/** Catálogo en SQLite: lo edita el operador; el orden de alta se conserva para las pantallas. */
export class SqliteStationRepository implements StationRepository {
  constructor(private readonly db: Db) {}

  /** Primera vez (o base nueva): el catálogo de la demo o el de STATIONS_FILE. */
  seedIfEmpty(stations: Station[]): void {
    const { n } = this.db.prepare('SELECT COUNT(*) AS n FROM stations').get() as { n: number };
    if (n > 0) return;
    this.db.transaction(() => {
      for (const station of stations) this.save(station);
    })();
  }

  save(station: Station): void {
    const record: StationRecord = {
      id: station.id,
      name: station.name,
      kind: station.kind,
      place: station.place,
      paused: station.paused ?? false,
      offers: station.offers.map((o) => ({
        id: o.id,
        label: o.label,
        priceCents: o.price.cents,
        quantity: o.grant.quantity,
        unit: o.grant.unit,
      })),
    };
    this.db
      .prepare(
        `INSERT INTO stations (id, snapshot, position, updated_at)
         VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM stations), ?)
         ON CONFLICT(id) DO UPDATE SET snapshot = excluded.snapshot, updated_at = excluded.updated_at`,
      )
      .run(station.id, JSON.stringify(record), new Date().toISOString());
  }

  list(): Station[] {
    const rows = this.db.prepare('SELECT snapshot FROM stations ORDER BY position').all() as SnapshotRow[];
    return rows.map((r) => toStation(r.snapshot));
  }

  findById(id: string): Station | null {
    const row = this.db.prepare('SELECT snapshot FROM stations WHERE id = ?').get(id) as
      SnapshotRow | undefined;
    return row ? toStation(row.snapshot) : null;
  }
}

function toStation(json: string): Station {
  const r = JSON.parse(json) as StationRecord;
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    place: r.place,
    paused: r.paused,
    offers: r.offers.map((o) => ({
      id: o.id,
      label: o.label,
      price: Money.ofCents(o.priceCents),
      grant: { quantity: o.quantity, unit: o.unit },
    })),
  };
}
