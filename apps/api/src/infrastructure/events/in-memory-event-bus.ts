import type { EventPublisher, EventStream } from '../../application/ports.js';
import type { DomainEvent } from '../../domain/events.js';

/** Bus en proceso: alimenta las pantallas en vivo (SSE). Un oyente que falla no tumba a los demás. */
export class InMemoryEventBus implements EventPublisher, EventStream {
  private readonly listeners = new Set<(event: DomainEvent) => void>();

  constructor(private readonly onListenerError: (error: unknown) => void = () => undefined) {}

  publish(events: readonly DomainEvent[]): void {
    for (const event of events) {
      for (const listener of this.listeners) {
        try {
          listener(event);
        } catch (error) {
          this.onListenerError(error);
        }
      }
    }
  }

  subscribe(listener: (event: DomainEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
