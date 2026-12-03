/* eslint-disable max-classes-per-file -- callers tell MÖVE failures apart by class, so the classes stay in one module */
/** A value the MÖVE wire format cannot carry; `field` names it so the caller can attribute the record. */
export class AmetrasValidationError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = 'AmetrasValidationError';
    this.field = field;
  }
}

/** Codes MÖVE answers when a lookup simply finds nothing; the client returns an empty result for them. */
export const NO_DATA_CODES: ReadonlySet<number> = new Set([18, 317, 1411, 1798, 2536]);

export const AUTH_CODES = { customerMissing: 7001, wrongPassword: 7002, accessDenied: 7017 } as const;

/** MÖVE gave up on the request itself, so retrying can succeed where a business code would fail again. */
export const MOEVE_TIMEOUT_CODE = 9999;

export interface AmetrasMessage {
  code: number;
  message: string;
}

/** MÖVE processed the request and refused it; `code` is the first code that is not a no-data code. */
export class AmetrasError extends Error {
  readonly operation: string;
  readonly code: number;
  readonly messages: AmetrasMessage[];
  /**
   * Whether the answer carried output beside its exceptions, a sign MÖVE may have written despite refusing. Undefined
   * when the operation's response defines no output, so the answer cannot tell.
   */
  readonly hadOutput: boolean | undefined;

  constructor(operation: string, code: number, messages: AmetrasMessage[], hadOutput?: boolean) {
    const text = messages.find((entry) => entry.code === code)?.message;
    super(`MÖVE refused ${operation} with code ${code}${text ? `: ${text}` : ''}`);
    this.name = 'AmetrasError';
    this.operation = operation;
    this.code = code;
    this.messages = messages;
    this.hadOutput = hadOutput;
  }
}

/**
 * The request got no usable answer: network, timeout, gateway or SOAP fault. A retry can succeed, but a write may
 * already have reached MÖVE.
 */
export class AmetrasTransportError extends Error {
  readonly operation: string;
  readonly status?: number;

  constructor(operation: string, message: string, status?: number) {
    super(message);
    this.name = 'AmetrasTransportError';
    this.operation = operation;
    this.status = status;
  }
}
