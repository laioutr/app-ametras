import { describe, expect, it } from 'vitest';
import {
  approximateDateFromMoeve,
  approximateDateRange,
  checkLength,
  dateFromMoeve,
  dateToMoeve,
  decodeFixed,
  encodeFixed,
  moneyFromMoeve,
  moneyToMoeve,
  quantityFromMoeve,
  quantityToMoeve,
  timeFromMoeve,
  toMoeveText,
} from './codec';
import { AmetrasValidationError } from './errors';
import {
  changeCustomerDummy,
  changeNewsletterFlagDummy,
  createCustomerDummy,
  createSalesContractPositionExt01Dummy,
  setMeansOfPaymentDummy,
} from './layouts';

const integer = { currency: 'EUR', amountsWithDecimalPoint: false };
const decimal = { currency: 'EUR', amountsWithDecimalPoint: true };

describe('moneyFromMoeve', () => {
  it('reads integer cents', () => {
    expect(moneyFromMoeve('10000', integer)).toEqual({ amount: 10000, currency: 'EUR' });
  });

  it('reads a decimal point with the flag on', () => {
    expect(moneyFromMoeve('100.00', decimal)).toEqual({ amount: 10000, currency: 'EUR' });
    expect(moneyFromMoeve('100.5', decimal)).toEqual({ amount: 10050, currency: 'EUR' });
    expect(moneyFromMoeve('100', decimal)).toEqual({ amount: 10000, currency: 'EUR' });
    expect(moneyFromMoeve('19.99', decimal)).toEqual({ amount: 1999, currency: 'EUR' });
    expect(moneyFromMoeve('0.07', decimal)).toEqual({ amount: 7, currency: 'EUR' });
  });

  it('rejects a decimal point with the flag off, naming the flag', () => {
    expect(() => moneyFromMoeve('100.00', integer)).toThrow(AmetrasValidationError);
    expect(() => moneyFromMoeve('100.00', integer)).toThrow(/amountsWithDecimalPoint/);
  });

  it('rejects more than two decimals', () => {
    expect(() => moneyFromMoeve('1.001', decimal)).toThrow(AmetrasValidationError);
  });

  it('accepts negative amounts', () => {
    expect(moneyFromMoeve('-1500', integer)).toEqual({ amount: -1500, currency: 'EUR' });
    expect(moneyFromMoeve('-15.5', decimal)).toEqual({ amount: -1550, currency: 'EUR' });
    expect(Object.is(moneyFromMoeve('-0', integer)?.amount, 0)).toBe(true);
  });

  it('returns undefined for empty input and throws on garbage', () => {
    expect(moneyFromMoeve(undefined, integer)).toBeUndefined();
    expect(moneyFromMoeve('', integer)).toBeUndefined();
    expect(moneyFromMoeve('  ', integer)).toBeUndefined();
    expect(() => moneyFromMoeve('12a', integer)).toThrow(AmetrasValidationError);
    expect(() => moneyFromMoeve('1,5', decimal)).toThrow(AmetrasValidationError);
  });

  it('accepts zero-padded amounts', () => {
    expect(moneyFromMoeve('0000000000000001500', integer)).toEqual({ amount: 1500, currency: 'EUR' });
    expect(() => moneyFromMoeve('1234567890123456', integer)).toThrow(AmetrasValidationError);
  });

  it('carries the configured currency', () => {
    expect(moneyFromMoeve('500', { currency: 'CHF', amountsWithDecimalPoint: false })?.currency).toBe('CHF');
  });
});

describe('moneyToMoeve', () => {
  it('inverts moneyFromMoeve in both modes', () => {
    for (const raw of ['0', '7', '1999', '10000', '-1500', '-5']) {
      expect(moneyToMoeve(moneyFromMoeve(raw, integer)!, integer)).toBe(raw);
    }
    for (const raw of ['0.00', '0.07', '19.99', '100.00', '-15.50', '-0.05']) {
      expect(moneyToMoeve(moneyFromMoeve(raw, decimal)!, decimal)).toBe(raw);
    }
  });

  it('rejects a fractional amount', () => {
    expect(() => moneyToMoeve({ amount: 19.99, currency: 'EUR' }, integer)).toThrow(AmetrasValidationError);
  });
});

describe('quantityFromMoeve', () => {
  it('scales by the decimals', () => {
    expect(quantityFromMoeve('150', 2, integer)).toBe(1.5);
    expect(quantityFromMoeve('3', 2, integer)).toBe(0.03);
    expect(quantityFromMoeve('7', 0, integer)).toBe(7);
    expect(quantityFromMoeve('-250', 2, integer)).toBe(-2.5);
  });

  it('reads a whole value and a decimal point with the flag on', () => {
    expect(quantityFromMoeve('3', 2, decimal)).toBe(3);
    expect(quantityFromMoeve('1.5', 2, decimal)).toBe(1.5);
    expect(quantityFromMoeve('-0.25', 2, decimal)).toBe(-0.25);
  });

  it('rejects a decimal point with the flag off, and too many decimals with it on', () => {
    expect(() => quantityFromMoeve('1.5', 2, integer)).toThrow(/amountsWithDecimalPoint/);
    expect(() => quantityFromMoeve('1.234', 2, decimal)).toThrow(/amountsWithDecimalPoint/);
  });

  it('rejects invalid decimals', () => {
    expect(() => quantityFromMoeve('1', -1, integer)).toThrow(AmetrasValidationError);
    expect(() => quantityFromMoeve('1', 1.5, integer)).toThrow(AmetrasValidationError);
  });

  it('returns undefined for empty input and throws on garbage', () => {
    expect(quantityFromMoeve(undefined, 2, integer)).toBeUndefined();
    expect(quantityFromMoeve('', 2, integer)).toBeUndefined();
    expect(() => quantityFromMoeve('x', 2, integer)).toThrow(AmetrasValidationError);
  });
});

describe('quantityToMoeve', () => {
  it('writes implied decimals with the flag off and a decimal point with it on', () => {
    expect(quantityToMoeve(1, 2, integer)).toBe('100');
    expect(quantityToMoeve(12, 2, integer)).toBe('1200');
    expect(quantityToMoeve(7, 0, integer)).toBe('7');
    expect(quantityToMoeve(1, 2, decimal)).toBe('1.00');
    expect(quantityToMoeve(12, 0, decimal)).toBe('12');
  });

  it('inverts quantityFromMoeve', () => {
    for (const opts of [integer, decimal]) {
      expect(quantityFromMoeve(quantityToMoeve(3, 2, opts), 2, opts)).toBe(3);
    }
  });

  it('rejects anything but a positive whole quantity', () => {
    expect(() => quantityToMoeve(0, 2, integer)).toThrow(AmetrasValidationError);
    expect(() => quantityToMoeve(1.5, 2, integer)).toThrow(AmetrasValidationError);
    expect(() => quantityToMoeve(-1, 2, integer)).toThrow(AmetrasValidationError);
    expect(() => quantityToMoeve(1, -1, integer)).toThrow(AmetrasValidationError);
  });
});

describe('dateFromMoeve', () => {
  it('reads YYYYMMDD as number or string', () => {
    expect(dateFromMoeve(20251231)).toBe('2025-12-31');
    expect(dateFromMoeve('20251231')).toBe('2025-12-31');
  });

  it('reads DDMMYY into the 2000s', () => {
    expect(dateFromMoeve('311225')).toBe('2025-12-31');
    expect(dateFromMoeve(311225)).toBe('2025-12-31');
    expect(dateFromMoeve(10125)).toBe('2025-01-01');
  });

  it('returns undefined for empty, zero, invalid and garbage values', () => {
    expect(dateFromMoeve(0)).toBeUndefined();
    expect(dateFromMoeve('')).toBeUndefined();
    expect(dateFromMoeve(undefined)).toBeUndefined();
    expect(dateFromMoeve(20250231)).toBeUndefined();
    expect(dateFromMoeve('310225')).toBeUndefined();
    expect(dateFromMoeve('abcdefgh')).toBeUndefined();
    expect(dateFromMoeve('2025123')).toBeUndefined();
  });

  it('accepts a leap day only in a leap year', () => {
    expect(dateFromMoeve(20240229)).toBe('2024-02-29');
    expect(dateFromMoeve(20250229)).toBeUndefined();
  });
});

describe('dateToMoeve', () => {
  it('writes YYYYMMDD as a number', () => {
    expect(dateToMoeve('2025-12-31')).toBe(20251231);
  });

  it('rejects anything but a real ISO date', () => {
    expect(() => dateToMoeve('2025-02-31')).toThrow(AmetrasValidationError);
    expect(() => dateToMoeve('31.12.2025')).toThrow(AmetrasValidationError);
  });
});

describe('approximateDateFromMoeve', () => {
  it('reads a calendar week', () => {
    expect(approximateDateFromMoeve(20250052)).toEqual({ kind: 'week', year: 2025, week: 52 });
    expect(approximateDateFromMoeve('20260001')).toEqual({ kind: 'week', year: 2026, week: 1 });
  });

  it('reads a month part', () => {
    expect(approximateDateFromMoeve(20260351)).toEqual({ kind: 'monthPart', year: 2026, month: 3, part: 'begin' });
    expect(approximateDateFromMoeve(20261252)).toEqual({ kind: 'monthPart', year: 2026, month: 12, part: 'middle' });
    expect(approximateDateFromMoeve(20260253)).toEqual({ kind: 'monthPart', year: 2026, month: 2, part: 'end' });
  });

  it('returns undefined for anything else without throwing', () => {
    expect(approximateDateFromMoeve(undefined)).toBeUndefined();
    expect(approximateDateFromMoeve(0)).toBeUndefined();
    expect(approximateDateFromMoeve(20250054)).toBeUndefined();
    expect(approximateDateFromMoeve(20250000)).toBeUndefined();
    expect(approximateDateFromMoeve(20261351)).toBeUndefined();
    expect(approximateDateFromMoeve(20260054)).toBeUndefined();
    expect(approximateDateFromMoeve(20250115)).toBeUndefined();
    expect(approximateDateFromMoeve('weekly')).toBeUndefined();
  });
});

describe('approximateDateRange', () => {
  it('spans the ISO week Monday to Sunday', () => {
    expect(approximateDateRange({ kind: 'week', year: 2025, week: 1 })).toEqual({
      earliest: '2024-12-30',
      latest: '2025-01-05',
    });
    expect(approximateDateRange({ kind: 'week', year: 2025, week: 52 })).toEqual({
      earliest: '2025-12-22',
      latest: '2025-12-28',
    });
  });

  it('crosses the year boundary through week 53', () => {
    expect(approximateDateRange({ kind: 'week', year: 2026, week: 53 })).toEqual({
      earliest: '2026-12-28',
      latest: '2027-01-03',
    });
    expect(approximateDateRange({ kind: 'week', year: 2027, week: 1 })).toEqual({
      earliest: '2027-01-04',
      latest: '2027-01-10',
    });
  });

  it('splits a month into thirds', () => {
    expect(approximateDateRange({ kind: 'monthPart', year: 2026, month: 3, part: 'begin' })).toEqual({
      earliest: '2026-03-01',
      latest: '2026-03-10',
    });
    expect(approximateDateRange({ kind: 'monthPart', year: 2026, month: 3, part: 'middle' })).toEqual({
      earliest: '2026-03-11',
      latest: '2026-03-20',
    });
    expect(approximateDateRange({ kind: 'monthPart', year: 2026, month: 3, part: 'end' })).toEqual({
      earliest: '2026-03-21',
      latest: '2026-03-31',
    });
  });

  it('ends February on its last day, leap years included', () => {
    expect(approximateDateRange({ kind: 'monthPart', year: 2028, month: 2, part: 'end' }).latest).toBe('2028-02-29');
    expect(approximateDateRange({ kind: 'monthPart', year: 2026, month: 2, part: 'end' }).latest).toBe('2026-02-28');
  });
});

describe('timeFromMoeve', () => {
  it('reads HHMMSS', () => {
    expect(timeFromMoeve('083000')).toBe('08:30:00');
    expect(timeFromMoeve(83000)).toBe('08:30:00');
    expect(timeFromMoeve('235959')).toBe('23:59:59');
  });

  it('returns undefined for empty, zero and invalid values', () => {
    expect(timeFromMoeve(undefined)).toBeUndefined();
    expect(timeFromMoeve('')).toBeUndefined();
    expect(timeFromMoeve(0)).toBeUndefined();
    expect(timeFromMoeve('000000')).toBeUndefined();
    expect(timeFromMoeve('246000')).toBeUndefined();
    expect(timeFromMoeve('0830')).toBeUndefined();
    expect(timeFromMoeve('ab:cd:ef')).toBeUndefined();
  });
});

describe('toMoeveText', () => {
  it('transliterates what CCSID 1141 lacks', () => {
    expect(toMoeveText('Łódź ™')).toBe('Lódz TM');
    expect(toMoeveText('Žluťoučký kůň')).toBe('Zlutoucký kun');
    expect(toMoeveText('Szőlő hűtő')).toBe('Szolo huto');
    expect(toMoeveText('œuvre ĳs')).toBe('oeuvre ijs');
  });

  it('keeps every Latin-1 letter and replaces the currency sign', () => {
    expect(toMoeveText('é ñ ø æ þ Ð ç')).toBe('é ñ ø æ þ Ð ç');
    expect(toMoeveText('¤')).toBe('?');
  });

  it('composes decomposed input before checking it', () => {
    expect(toMoeveText('Mu\u0308ller')).toBe('Müller');
  });

  it('keeps German umlauts, sharp s and the euro sign', () => {
    expect(toMoeveText('Müller Äpfel Öl Straße ß 5 €')).toBe('Müller Äpfel Öl Straße ß 5 €');
  });

  it('replaces what cannot be written with a question mark per character', () => {
    expect(toMoeveText('😀')).toBe('?');
    expect(toMoeveText('a😀b')).toBe('a?b');
    expect(toMoeveText('日本')).toBe('??');
  });

  it('flattens typographic punctuation and control whitespace', () => {
    expect(toMoeveText('„Hi“ – ok…')).toBe('"Hi" - ok...');
    expect(toMoeveText('a\r\nb\tc')).toBe('a  b c');
  });
});

describe('checkLength', () => {
  it('throws with the field and the limit', () => {
    expect(() => checkLength('street', 'x'.repeat(31), 30)).toThrow(AmetrasValidationError);
    expect(() => checkLength('street', 'x'.repeat(31), 30)).toThrow(/street.*30/);
  });

  it('accepts a value at the limit', () => {
    expect(() => checkLength('street', 'x'.repeat(30), 30)).not.toThrow();
  });
});

describe('fixed layouts', () => {
  it('places a value at its documented position and round-trips', () => {
    const encoded = encodeFixed(setMeansOfPaymentDummy, { externalOrderNumber: 'LA-1001' });
    expect(encoded.indexOf('LA-1001')).toBe(54);
    expect(encoded).toHaveLength(179);
    expect(decodeFixed(setMeansOfPaymentDummy, encoded).externalOrderNumber).toBe('LA-1001');
  });

  it('pads A fields right with spaces and N fields left with zeros', () => {
    const encoded = encodeFixed(setMeansOfPaymentDummy, { externalOrderNumber: 'X', agreedDeposit: 1500, welcomeMail: 'J' });
    expect(encoded.slice(54, 89)).toBe('X'.padEnd(35, ' '));
    expect(encoded.slice(90, 99)).toBe('000001500');
    expect(encoded[160]).toBe('J');
    expect(decodeFixed(setMeansOfPaymentDummy, encoded)).toMatchObject({
      externalOrderNumber: 'X',
      agreedDeposit: '000001500',
      welcomeMail: 'J',
    });
  });

  it('leaves unset fields and gaps blank', () => {
    const encoded = encodeFixed(setMeansOfPaymentDummy, { klarnaPaymentTerm: 'K' });
    expect(encoded[155]).toBe('K');
    expect(encoded.replace('K', ' ').trim()).toBe('');
  });

  it('throws when a value exceeds its field, naming it', () => {
    expect(() => encodeFixed(changeCustomerDummy, { customerType: 'ABC' })).toThrow(AmetrasValidationError);
    expect(() => encodeFixed(changeCustomerDummy, { customerType: 'ABC' })).toThrow(/customerType/);
  });

  it('rejects negative, fractional and non-numeric values on an N field', () => {
    for (const value of [-1, 1.5, NaN, '-1', '1.5', 'abc', '']) {
      expect(() => encodeFixed(setMeansOfPaymentDummy, { agreedDeposit: value })).toThrow(/agreedDeposit/);
    }
    expect(encodeFixed(setMeansOfPaymentDummy, { agreedDeposit: '15' }).slice(90, 99)).toBe('000000015');
  });

  it('keeps later fields in place when an A value holds a non-BMP character', () => {
    const encoded = encodeFixed(createCustomerDummy, { customerType: 'A😀', taxNumber2: 'T2', guest: 'J' });
    expect(encoded.slice(20, 22)).toBe('A?');
    expect(encoded.slice(22, 24)).toBe('T2');
    expect(encoded[40]).toBe('J');
    expect(encoded).toHaveLength(41);
  });

  it('throws on an unknown key', () => {
    expect(() => encodeFixed(changeCustomerDummy, { customerKind: 'X' })).toThrow(/customerKind/);
  });

  it('declares the documented layouts without overlap', () => {
    for (const layout of [
      setMeansOfPaymentDummy,
      createCustomerDummy,
      createSalesContractPositionExt01Dummy,
      changeNewsletterFlagDummy,
      changeCustomerDummy,
    ]) {
      const sorted = [...layout].sort((a, b) => a.from - b.from);
      sorted.forEach((field, index) => {
        expect(field.to).toBeGreaterThanOrEqual(field.from);
        if (index > 0) expect(field.from).toBeGreaterThan(sorted[index - 1]!.to);
      });
    }
    expect(changeNewsletterFlagDummy).toHaveLength(10);
    expect(Math.max(...changeNewsletterFlagDummy.map((f) => f.to))).toBe(20);
    expect(createCustomerDummy.find((f) => f.name === 'guest')).toMatchObject({ from: 41, to: 41 });
    expect(createSalesContractPositionExt01Dummy.find((f) => f.name === 'shippingCosts')).toMatchObject({ from: 24, to: 32 });
  });
});
