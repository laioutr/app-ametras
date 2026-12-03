/** A value the MÖVE wire format cannot carry; `field` names it so the caller can attribute the record. */
export class AmetrasValidationError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = 'AmetrasValidationError';
    this.field = field;
  }
}
