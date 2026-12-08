/** Regla de negocio violada. El código es estable: la presentación lo traduce a HTTP. */
export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export type DomainErrorCode =
  | 'INVALID_AMOUNT'
  | 'INVALID_PHONE'
  | 'INVALID_STATION'
  | 'UNKNOWN_OFFER'
  | 'STATION_OFFLINE'
  | 'NOT_EXTENDABLE'
  | 'INVALID_TRANSITION'
  | 'INVALID_CODE'
  | 'INVALID_PHOTO'
  | 'STATION_PAUSED'
  | 'LINE_FULL';
