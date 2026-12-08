import { DomainError } from '../../domain/errors.js';
import type { DomainEvent } from '../../domain/events.js';
import { validatePhoto } from '../../domain/photo.js';
import { NotFoundError } from '../errors.js';
import type { ActivationRepository, Clock, EventPublisher, PhotoStore, StoredPhoto } from '../ports.js';

export interface PhotoDeps {
  activations: ActivationRepository;
  photos: PhotoStore;
  publisher: EventPublisher;
  clock: Clock;
  /** Horas que se guarda cada tira: el recibo es privado, pero no tiene por qué ser eterno. */
  retentionHours: number;
}

/**
 * Retratos de la cabina (ADR 0009). La máquina (con el token de SU estación) sube la tira mientras la
 * activación está encendida; quien pagó la ve y la descarga desde su recibo privado; se borra sola.
 */
export class PhotoBooth {
  constructor(private readonly deps: PhotoDeps) {}

  attach(stationId: string, activationId: string, bytes: Uint8Array): void {
    const activation = this.deps.activations.findById(activationId);
    if (activation?.stationId !== stationId) throw new NotFoundError('Activación');
    const s = activation.toSnapshot();
    if (s.kind !== 'photo') throw new DomainError('INVALID_TRANSITION', 'Esta máquina no toma fotos');
    if (s.status !== 'RUNNING') {
      throw new DomainError('INVALID_TRANSITION', 'Solo se suben fotos mientras la cabina está encendida');
    }
    validatePhoto(bytes);
    this.deps.photos.put(activationId, bytes, this.deps.clock.now());
    const event: DomainEvent = {
      type: 'PhotoAttached',
      activationId,
      purchaseId: activation.purchaseId,
      stationId,
      occurredAt: this.deps.clock.now(),
    };
    this.deps.publisher.publish([event]);
  }

  forPurchase(purchaseId: string): StoredPhoto {
    const activation = this.deps.activations.findByPurchaseId(purchaseId);
    const photo = activation ? this.deps.photos.get(activation.id) : null;
    if (!photo || this.isExpired(photo)) throw new NotFoundError('Foto');
    return photo;
  }

  hasPhoto(activationId: string): boolean {
    return this.deps.photos.has(activationId);
  }

  purgeExpired(): number {
    const cutoff = new Date(this.deps.clock.now().getTime() - this.deps.retentionHours * 3_600_000);
    return this.deps.photos.deleteOlderThan(cutoff);
  }

  private isExpired(photo: StoredPhoto): boolean {
    return this.deps.clock.now().getTime() - photo.createdAt.getTime() > this.deps.retentionHours * 3_600_000;
  }
}
