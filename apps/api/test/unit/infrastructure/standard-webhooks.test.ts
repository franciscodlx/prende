import { describe, expect, it } from 'vitest';
import { InvalidSignatureError } from '../../../src/application/errors.js';
import { StandardWebhooks } from '../../../src/infrastructure/pey/standard-webhooks.js';

// Vector oficial de la especificación Standard Webhooks.
const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
const ID = 'msg_p5jXN8AQM9LWM0D4loKWxJek';
const TS = 1614265330;
const BODY = '{"test": 2432232314}';
const SIGNATURE = 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=';
const NOW = new Date(TS * 1000);

const headers = (sig = SIGNATURE, ts = String(TS)) => ({
  'webhook-id': ID,
  'webhook-timestamp': ts,
  'webhook-signature': sig,
});

describe('StandardWebhooks', () => {
  const wh = new StandardWebhooks(SECRET);

  it('firma igual que el vector de la especificación', () => {
    expect(wh.sign(ID, TS, BODY)).toBe(SIGNATURE);
  });

  it('verifica y devuelve el webhook-id', () => {
    expect(wh.verify(BODY, headers(), NOW)).toBe(ID);
  });

  it('acepta varias firmas (rotación de secreto) si una coincide', () => {
    expect(wh.verify(BODY, headers(`v1,AAAA v1a,xyz ${SIGNATURE}`), NOW)).toBe(ID);
  });

  it('rechaza un cuerpo alterado (aunque sea un espacio)', () => {
    expect(() => wh.verify('{"test":2432232314}', headers(), NOW)).toThrow(InvalidSignatureError);
  });

  it('rechaza mensajes viejos o del futuro (anti-replay)', () => {
    expect(() => wh.verify(BODY, headers(), new Date((TS + 301) * 1000))).toThrow(/ventana/);
    expect(() => wh.verify(BODY, headers(), new Date((TS - 301) * 1000))).toThrow(/ventana/);
  });

  it('rechaza encabezados faltantes, timestamp inválido o firma de otro secreto', () => {
    expect(() => wh.verify(BODY, {}, NOW)).toThrow(/encabezados/);
    expect(() => wh.verify(BODY, headers(SIGNATURE, 'abc'), NOW)).toThrow(/entero/);
    const other = new StandardWebhooks('whsec_' + Buffer.from('otro-secreto').toString('base64'));
    expect(() => other.verify(BODY, headers(), NOW)).toThrow(/ninguna firma/);
  });

  it('no acepta un secreto vacío', () => {
    expect(() => new StandardWebhooks('whsec_')).toThrow(/vacío/);
  });
});
