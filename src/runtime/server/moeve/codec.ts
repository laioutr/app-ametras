import { AmetrasValidationError } from './errors';
import type { FixedLayout } from './layouts';
import type { Money } from '@laioutr-core/core-types/common';

export type { FixedLayout } from './layouts';

export interface CodecOptions {
  currency: string;
  amountsWithDecimalPoint: boolean;
}

// More digits than this no longer fit a double exactly, so the integer would silently change.
const MAX_DIGITS = 15;

const parseInteger = (field: string, raw: string): number => {
  const digits = raw.replace('-', '').replace(/^0+/, '');
  if (digits.length > MAX_DIGITS) throw new AmetrasValidationError(field, `${field} "${raw}" has more than ${MAX_DIGITS} digits`);
  // `|| 0` turns -0 into 0
  return Number(raw) || 0;
};

export const moneyFromMoeve = (raw: string | undefined, opts: CodecOptions): Money | undefined => {
  const text = raw?.trim();
  if (!text) return undefined;

  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new AmetrasValidationError('amount', `amount "${text}" is not a number`);
  const [, sign, whole, fraction] = match as unknown as [string, string, string, string | undefined];

  if (fraction === undefined) {
    // With the flag on, 100 means 100.00; with it off the value already is cents.
    const cents = opts.amountsWithDecimalPoint ? `${whole}00` : whole;
    return { amount: parseInteger('amount', sign + cents), currency: opts.currency };
  }
  if (!opts.amountsWithDecimalPoint) {
    throw new AmetrasValidationError('amount', `amount "${text}" has a decimal point but amountsWithDecimalPoint is off`);
  }
  if (fraction.length > 2) {
    throw new AmetrasValidationError('amount', `amount "${text}" has more than 2 decimals, which amountsWithDecimalPoint does not allow`);
  }
  return { amount: parseInteger('amount', sign + whole + fraction.padEnd(2, '0')), currency: opts.currency };
};

export const moneyToMoeve = (money: Money, opts: CodecOptions): string => {
  if (!Number.isSafeInteger(money.amount)) {
    throw new AmetrasValidationError('amount', `amount ${money.amount} is not an integer number of minor units`);
  }
  if (!opts.amountsWithDecimalPoint) return String(money.amount);
  const sign = money.amount < 0 ? '-' : '';
  const absolute = Math.abs(money.amount);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
};

export const quantityFromMoeve = (raw: string | undefined, decimals: number, opts: CodecOptions): number | undefined => {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new AmetrasValidationError('quantity', `decimals ${decimals} is not a non-negative integer`);
  }
  const text = raw?.trim();
  if (!text) return undefined;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new AmetrasValidationError('quantity', `quantity "${text}" is not a number`);
  const [, sign, whole, fraction] = match as unknown as [string, string, string, string | undefined];

  // Like amounts: without the flag an integer carries its decimals implied, with it an integer is a whole value.
  if (!opts.amountsWithDecimalPoint) {
    if (fraction !== undefined) {
      throw new AmetrasValidationError('quantity', `quantity "${text}" has a decimal point but amountsWithDecimalPoint is off`);
    }
    return parseInteger('quantity', text) / 10 ** decimals;
  }
  if (fraction !== undefined && fraction.length > decimals) {
    throw new AmetrasValidationError(
      'quantity',
      `quantity "${text}" has more than ${decimals} decimals, which amountsWithDecimalPoint does not allow`,
    );
  }
  return parseInteger('quantity', sign + whole + (fraction ?? '').padEnd(decimals, '0')) / 10 ** decimals;
};

/** A whole number of pieces, in the same two notations `quantityFromMoeve` reads. */
export const quantityToMoeve = (quantity: number, decimals: number, opts: CodecOptions): string => {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new AmetrasValidationError('quantity', `decimals ${decimals} is not a non-negative integer`);
  }
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new AmetrasValidationError('quantity', `quantity ${quantity} is not a positive whole number`);
  }
  if (!opts.amountsWithDecimalPoint) return `${quantity}${'0'.repeat(decimals)}`;
  return decimals === 0 ? String(quantity) : `${quantity}.${'0'.repeat(decimals)}`;
};

const pad = (value: number, length: number) => String(value).padStart(length, '0');

const isRealDate = (year: number, month: number, day: number): boolean => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

// MÖVE sends numeric fields as integers, so a leading zero is lost on the way.
const digitsOf = (raw: number | string | undefined, minLength: number): string | undefined => {
  if (raw === undefined) return undefined;
  const text = typeof raw === 'number' ? String(raw) : raw.trim();
  if (!/^\d+$/.test(text)) return undefined;
  return typeof raw === 'number' && text.length < minLength ? text.padStart(minLength, '0') : text;
};

export const dateFromMoeve = (raw: number | string | undefined): string | undefined => {
  const digits = digitsOf(raw, 6);
  if (!digits || /^0+$/.test(digits)) return undefined;
  let year: number;
  let month: number;
  let day: number;
  if (digits.length === 8) {
    year = Number(digits.slice(0, 4));
    month = Number(digits.slice(4, 6));
    day = Number(digits.slice(6, 8));
  } else if (digits.length === 6) {
    day = Number(digits.slice(0, 2));
    month = Number(digits.slice(2, 4));
    year = 2000 + Number(digits.slice(4, 6));
  } else {
    return undefined;
  }
  return isRealDate(year, month, day) ? `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}` : undefined;
};

export const dateToMoeve = (iso: string): number => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match || !isRealDate(Number(match[1]), Number(match[2]), Number(match[3]))) {
    throw new AmetrasValidationError('date', `date "${iso}" is not an ISO date (YYYY-MM-DD)`);
  }
  return Number(`${match[1]}${match[2]}${match[3]}`);
};

export type ApproximateDate =
  | { kind: 'week'; year: number; week: number }
  | { kind: 'monthPart'; year: number; month: number; part: 'begin' | 'middle' | 'end' };

const MONTH_PARTS = { 51: 'begin', 52: 'middle', 53: 'end' } as const;

export const approximateDateFromMoeve = (raw: number | string | undefined): ApproximateDate | undefined => {
  const digits = digitsOf(raw, 8);
  if (digits?.length !== 8) return undefined;
  const year = Number(digits.slice(0, 4));
  const month = Number(digits.slice(4, 6));
  const tail = Number(digits.slice(6, 8));

  if (month === 0) return tail >= 1 && tail <= 53 ? { kind: 'week', year, week: tail } : undefined;
  if (month >= 1 && month <= 12 && tail in MONTH_PARTS) {
    return { kind: 'monthPart', year, month, part: MONTH_PARTS[tail as keyof typeof MONTH_PARTS] };
  }
  return undefined;
};

const isoOf = (date: Date): string => date.toISOString().slice(0, 10);

const DAY_MS = 86_400_000;

// Month thirds (1-10, 11-20, 21-end) are an assumption until Ametras confirms how the begin/middle/end codes divide a month.
export const approximateDateRange = (approx: ApproximateDate): { earliest: string; latest: string } => {
  if (approx.kind === 'week') {
    // ISO-8601: week 1 contains 4 January, and `year` is the week-year.
    const january4 = new Date(Date.UTC(approx.year, 0, 4));
    const mondayOffset = (january4.getUTCDay() + 6) % 7;
    const monday = january4.getTime() - mondayOffset * DAY_MS + (approx.week - 1) * 7 * DAY_MS;
    return { earliest: isoOf(new Date(monday)), latest: isoOf(new Date(monday + 6 * DAY_MS)) };
  }
  const lastDay = new Date(Date.UTC(approx.year, approx.month, 0)).getUTCDate();
  const [first, last] = { begin: [1, 10], middle: [11, 20], end: [21, lastDay] }[approx.part];
  const prefix = `${pad(approx.year, 4)}-${pad(approx.month, 2)}`;
  return { earliest: `${prefix}-${pad(first, 2)}`, latest: `${prefix}-${pad(last, 2)}` };
};

/** MÖVE records wall-clock dates and times without a zone; its installations run in Central European time. */
export const MOEVE_TIME_ZONE = 'Europe/Berlin';

const dayFormat = new Intl.DateTimeFormat('en-US', { timeZone: MOEVE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** The ISO date it is in MÖVE's time zone at `instant`. */
export const moeveDateAt = (instant: Date): string => {
  const part = (type: Intl.DateTimeFormatPartTypes) => dayFormat.formatToParts(instant).find((each) => each.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
};

export const timeFromMoeve = (raw: number | string | undefined): string | undefined => {
  const digits = digitsOf(raw, 6);
  if (digits?.length !== 6 || /^0+$/.test(digits)) return undefined;
  const hours = Number(digits.slice(0, 2));
  const minutes = Number(digits.slice(2, 4));
  const seconds = Number(digits.slice(4, 6));
  if (hours > 23 || minutes > 59 || seconds > 59) return undefined;
  return `${digits.slice(0, 2)}:${digits.slice(2, 4)}:${digits.slice(4, 6)}`;
};

// CCSID 1141 is Latin-1 plus the euro sign, with the euro in place of the currency sign (U+00A4).
const KEEP = /[ -~¡-£¥-ÿ€]/u;

// Letters NFKD leaves whole, plus punctuation and symbols that would otherwise become '?'.
const TRANSLITERATION: Record<string, string> = {
  Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', ı: 'i', Ħ: 'H', ħ: 'h',
  Œ: 'OE', œ: 'oe', Ĳ: 'IJ', ĳ: 'ij', ẞ: 'SS',
  '™': 'TM', '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '–': '-', '—': '-', '…': '...',
  '\u00A0': ' ', '\t': ' ', '\r': ' ', '\n': ' ',
};

const COMBINING_MARKS = /\p{M}/gu;

export const toMoeveText = (value: string): string =>
  // Decomposed input (u + combining diaeresis) would otherwise lose its umlaut in the strip below.
  Array.from(value.normalize('NFC'))
    .map((char) => {
      const mapped = TRANSLITERATION[char];
      if (mapped !== undefined) return mapped;
      if (KEEP.test(char)) return char;
      return Array.from(char.normalize('NFKD').replace(COMBINING_MARKS, ''))
        .map((part) => (KEEP.test(part) ? part : '?'))
        .join('');
    })
    .join('');

export const checkLength = (field: string, value: string, max: number): void => {
  if (value.length > max) {
    throw new AmetrasValidationError(field, `${field} is ${value.length} characters long, the limit is ${max}`);
  }
};

export const encodeFixed = (layout: FixedLayout, values: Record<string, string | number>): string => {
  for (const key of Object.keys(values)) {
    if (!layout.some((field) => field.name === key)) throw new AmetrasValidationError(key, `${key} is not a field of this layout`);
  }
  const chars = Array.from({ length: Math.max(...layout.map((field) => field.to)) }, () => ' ');
  for (const field of layout) {
    const value = values[field.name];
    if (value === undefined) continue;
    const width = field.to - field.from + 1;
    let text: string;
    if (field.type === 'N') {
      text = String(value);
      const valid = typeof value === 'number' ? Number.isSafeInteger(value) && value >= 0 : /^\d+$/.test(text);
      if (!valid) throw new AmetrasValidationError(field.name, `${field.name} must be a non-negative integer, got "${text}"`);
    } else {
      // One character per position: a surrogate pair would shift every later field.
      text = toMoeveText(String(value));
    }
    if (text.length > width) {
      throw new AmetrasValidationError(field.name, `${field.name} is ${text.length} characters long, the field holds ${width}`);
    }
    const padded = field.type === 'N' ? text.padStart(width, '0') : text.padEnd(width, ' ');
    chars.splice(field.from - 1, width, ...padded);
  }
  return chars.join('');
};

export const decodeFixed = (layout: FixedLayout, raw: string): Record<string, string> =>
  Object.fromEntries(layout.map((field) => [field.name, raw.slice(field.from - 1, field.to).trim()]));
