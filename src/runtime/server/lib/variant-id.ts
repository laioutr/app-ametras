import { AmetrasValidationError } from '../moeve/errors';

const VARIANT_ID = /^(\d{7})-(\d{2})$/;

/** Reads a MÖVE article id: a 7-digit item number and a 2-digit version, as `NNNNNNN-NN`. */
export const parseVariantId = (id: string): { itemNumber: number; itemVersion: number } | undefined => {
  const match = VARIANT_ID.exec(id);
  if (!match) return undefined;
  return { itemNumber: Number(match[1]), itemVersion: Number(match[2]) };
};

const assertPart = (field: 'itemNumber' | 'itemVersion', value: number, max: number) => {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new AmetrasValidationError(field, `${field} ${value} does not fit a MÖVE article id (0 to ${max})`);
  }
};

export const variantIdOf = (itemNumber: number, itemVersion: number): string => {
  assertPart('itemNumber', itemNumber, 9_999_999);
  assertPart('itemVersion', itemVersion, 99);
  return `${String(itemNumber).padStart(7, '0')}-${String(itemVersion).padStart(2, '0')}`;
};
