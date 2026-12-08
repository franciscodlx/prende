import { describe, expect, it } from 'vitest';
import type { ActivationRepository } from '../../../src/application/ports.js';
import { PhotoBooth } from '../../../src/application/use-cases/photos.js';
import { openDatabase, SqlitePhotoStore } from '../../../src/infrastructure/persistence/sqlite.js';

describe('retención de las tiras', () => {
  it('se borran solas al vencer y ya no se sirven aunque la purga no haya corrido', () => {
    const db = openDatabase(':memory:');
    db.pragma('foreign_keys = OFF'); // aquí solo importa la tabla de fotos
    let now = new Date('2026-12-08T10:00:00Z');
    const store = new SqlitePhotoStore(db);
    const activations = {
      findByPurchaseId: (id: string) => (id === 'p1' ? { id: 'a1' } : null),
    } as unknown as ActivationRepository;
    const booth = new PhotoBooth({
      activations,
      photos: store,
      publisher: { publish: () => undefined },
      clock: { now: () => now },
      retentionHours: 24,
    });
    store.put('a1', new Uint8Array([1, 2, 3]), now);
    store.put('a2', new Uint8Array([4]), new Date('2026-12-08T20:00:00Z'));
    expect(booth.forPurchase('p1').bytes).toEqual(new Uint8Array([1, 2, 3]));

    now = new Date('2026-12-09T11:00:00Z'); // 25 h después
    expect(() => booth.forPurchase('p1')).toThrow(/Foto/);
    expect(booth.purgeExpired()).toBe(1);
    expect(store.has('a1')).toBe(false);
    expect(store.has('a2')).toBe(true);
    db.close();
  });
});
