import { describe, expect, it } from 'vitest';
import { validatePhoto } from '../../../src/domain/photo.js';

describe('validatePhoto', () => {
  const jpeg = (n: number) => {
    const b = new Uint8Array(n).fill(7);
    b.set([0xff, 0xd8, 0xff], 0);
    b.set([0xff, 0xd9], n - 2);
    return b;
  };
  it('acepta un JPEG completo', () => {
    expect(() => {
      validatePhoto(jpeg(2048));
    }).not.toThrow();
  });
  it('rechaza demasiado chico, demasiado grande o sin marcas JPEG', () => {
    expect(() => {
      validatePhoto(jpeg(100));
    }).toThrow(/1 KB/);
    expect(() => {
      validatePhoto(jpeg(4 * 1024 * 1024 + 1));
    }).toThrow(/4 MB/);
    const png = jpeg(2048);
    png.set([0x89, 0x50, 0x4e], 0);
    expect(() => {
      validatePhoto(png);
    }).toThrow(/JPEG/);
  });
});
