import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import {
  InvalidSignatureError,
  MalformedNotificationError,
  NotFoundError,
  PaymentProviderError,
  TooManyRequestsError,
  UnauthorizedDeviceError,
} from '../../application/errors.js';
import { DomainError } from '../../domain/errors.js';
import type { Logger } from './logger.js';

const DOMAIN_STATUS: Record<DomainError['code'], number> = {
  INVALID_AMOUNT: 422,
  INVALID_PHONE: 422,
  INVALID_STATION: 422,
  UNKNOWN_OFFER: 422,
  STATION_OFFLINE: 409,
  NOT_EXTENDABLE: 409,
  INVALID_TRANSITION: 409,
  INVALID_CODE: 403,
  INVALID_PHOTO: 422,
  STATION_PAUSED: 409,
  LINE_FULL: 409,
};

export function errorHandler(logger: Logger) {
  return (error: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    if (error instanceof ZodError) {
      res.status(400).json({
        error: { type: 'INVALID_REQUEST', message: error.issues[0]?.message ?? 'Solicitud inválida' },
      });
    } else if (error instanceof DomainError) {
      res.status(DOMAIN_STATUS[error.code]).json({ error: { type: error.code, message: error.message } });
    } else if (error instanceof NotFoundError) {
      res.status(404).json({ error: { type: 'NOT_FOUND', message: error.message } });
    } else if (error instanceof TooManyRequestsError) {
      res.status(429).json({ error: { type: 'TOO_MANY_REQUESTS', message: error.message } });
    } else if (error instanceof UnauthorizedDeviceError) {
      res.status(401).json({ error: { type: 'UNAUTHORIZED_DEVICE', message: error.message } });
    } else if (error instanceof InvalidSignatureError) {
      logger.warn({ reason: error.message }, 'webhook rechazado');
      res.status(401).json({ error: { type: 'INVALID_SIGNATURE', message: 'Firma inválida' } });
    } else if (error instanceof MalformedNotificationError) {
      logger.warn({ reason: error.message }, 'webhook malformado');
      res.status(400).json({ error: { type: 'MALFORMED', message: error.message } });
    } else if (error instanceof PaymentProviderError) {
      logger.error({ status: error.status, type: error.providerType }, error.message);
      sendProviderError(res, error);
    } else if (isClientHttpError(error)) {
      res.status(error.status).json({
        error: {
          type: error.status === 413 ? 'TOO_LARGE' : 'INVALID_REQUEST',
          message: error.status === 413 ? 'El archivo es demasiado grande' : 'Solicitud inválida',
        },
      });
    } else if (error instanceof SyntaxError) {
      res.status(400).json({ error: { type: 'INVALID_JSON', message: 'JSON inválido' } });
    } else {
      logger.error({ err: error }, 'error no controlado');
      res.status(500).json({ error: { type: 'INTERNAL', message: 'Algo salió mal' } });
    }
  };
}

/** Errores 4xx de body-parser (cuerpo demasiado grande, tipo no soportado…). */
function isClientHttpError(error: unknown): error is { status: number } {
  if (typeof error !== 'object' || error === null || !('status' in error)) return false;
  const { status } = error;
  return typeof status === 'number' && status >= 400 && status < 500 && !(error instanceof SyntaxError);
}

/**
 * Nunca respondemos 502/504: detrás de Cloudflare esos estados se reemplazan por su página de error
 * y el cliente pierde el mensaje. Pey rechazó (4xx) → 424, el problema es de configuración o de datos
 * y reintentar no sirve. Pey caído o lento (5xx, red) → 503 con Retry-After.
 */
function sendProviderError(res: Response, error: PaymentProviderError): void {
  const rejected = error.status !== undefined && error.status >= 400 && error.status < 500;
  if (rejected) {
    const codiDisabled = /codi/i.test(error.message) && /enabled|habilitad|activ/i.test(error.message);
    res.status(424).json({
      error: {
        type: codiDisabled ? 'CODI_NOT_ENABLED' : 'PROVIDER_REJECTED',
        message: codiDisabled
          ? 'Este punto de venta todavía no tiene CoDi activado. No se te cobró nada.'
          : 'El banco rechazó el cobro. No se te cobró nada.',
      },
    });
    return;
  }
  res
    .status(503)
    .set('Retry-After', '30')
    .json({
      error: {
        type: 'PROVIDER_UNAVAILABLE',
        message: 'El banco no respondió. Intenta de nuevo en un momento.',
      },
    });
}
