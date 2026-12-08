import { describe, expect, it } from 'vitest';
import { FixedWindowLimiter } from '../../../src/presentation/http/rate-limit.js';

describe('FixedWindowLimiter', () => {
  it('deja pasar hasta el tope por clave y luego dice cuánto esperar', () => {
    let t = 0;
    const limiter = new FixedWindowLimiter(2, 60_000, () => t);
    expect(limiter.hit('a')).toBeNull();
    expect(limiter.hit('a')).toBeNull();
    expect(limiter.blocked('a')).toBe(60);
    expect(limiter.hit('a')).toBe(60);
    expect(limiter.hit('b')).toBeNull(); // cada cliente con su ventana
    t = 45_000;
    expect(limiter.hit('a')).toBe(15);
  });

  it('la ventana se renueva sola', () => {
    let t = 0;
    const limiter = new FixedWindowLimiter(1, 1000, () => t);
    limiter.hit('a');
    expect(limiter.blocked('a')).toBe(1);
    t = 1000;
    expect(limiter.blocked('a')).toBeNull();
    expect(limiter.hit('a')).toBeNull();
  });
});
