import { describe, expect, it } from 'vitest';
import { StreamTickets } from '../../../src/presentation/http/stream-tickets.js';

describe('StreamTickets', () => {
  it('caduca a los 60 s y no se reutiliza', () => {
    let t = 0;
    const tickets = new StreamTickets(60_000, () => t);
    const a = tickets.issue('admin');
    t = 59_999;
    expect(tickets.redeem(a, 'admin')).toBe(true);
    expect(tickets.redeem(a, 'admin')).toBe(false);
    const b = tickets.issue('admin');
    t += 60_000;
    expect(tickets.redeem(b, 'admin')).toBe(false);
    expect(tickets.redeem(undefined, 'admin')).toBe(false);
  });
});
