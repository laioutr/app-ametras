import { describe, expect, it } from 'vitest';
import { parseVariantId, variantIdOf } from './variant-id';
import { AmetrasValidationError } from '../moeve';

describe('parseVariantId', () => {
  it('reads the item number and version of a MÖVE article id', () => {
    expect(parseVariantId('1234567-01')).toEqual({ itemNumber: 1234567, itemVersion: 1 });
    expect(parseVariantId('0000042-03')).toEqual({ itemNumber: 42, itemVersion: 3 });
  });

  it.each(['abc', '123-1', '', '1234567-1', '12345678-01', '1234567-001', ' 1234567-01', '1234567_01', '１２３４５６７-01'])(
    'returns undefined for %j',
    (id) => {
      expect(parseVariantId(id)).toBeUndefined();
    }
  );
});

describe('variantIdOf', () => {
  it('zero-pads both parts', () => {
    expect(variantIdOf(42, 3)).toBe('0000042-03');
    expect(variantIdOf(9_999_999, 99)).toBe('9999999-99');
    expect(variantIdOf(0, 0)).toBe('0000000-00');
  });

  it('round-trips through parseVariantId', () => {
    expect(parseVariantId(variantIdOf(1234567, 1))).toEqual({ itemNumber: 1234567, itemVersion: 1 });
  });

  it.each([
    [10_000_000, 1, 'itemNumber'],
    [-1, 1, 'itemNumber'],
    [1.5, 1, 'itemNumber'],
    [Number.NaN, 1, 'itemNumber'],
    [1, 100, 'itemVersion'],
    [1, -1, 'itemVersion'],
    [1, Number.POSITIVE_INFINITY, 'itemVersion'],
  ])('refuses %d-%d, naming %s', (itemNumber, itemVersion, field) => {
    const call = () => variantIdOf(itemNumber, itemVersion);
    expect(call).toThrow(AmetrasValidationError);
    try {
      call();
    } catch (error) {
      expect((error as AmetrasValidationError).field).toBe(field);
    }
  });
});
