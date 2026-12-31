import { plainText } from './plainText';
import type { Attribute } from '../productr/client';
import type { Said } from './articleValues';
import { saidIn } from '../articles/words';

/** What a cell of an import holds at most. */
const CELL_CHARS = 65_536;
/** What an attribute of plain text holds at most. */
const TEXT_CHARS = 10_000;
/** Column names of an import that are no attribute's. */
const PLAIN_COLUMNS = new Set(
  'variant_id sku gtin external_id product_id product_code family family_variant enabled categories slug'.split(' ')
);
/** The units a measure may be sent in where the attribute has another of the same line; Productr converts it. */
const UNITS = [
  ['mm', 'cm', 'dm', 'm'],
  ['mg', 'g', 'kg', 't'],
  ['ml', 'cl', 'l'],
];
const YES = ['true', 'yes', 'ja', '1'];
const NO = ['false', 'no', 'nein', '0'];

function measure(text: string, unit: string | null | undefined): string | undefined {
  const [, number, given] = /^(-?\d+(?:[.,]\d+)?)\s*(\S.*)?$/.exec(text) ?? [];
  if (number === undefined) return undefined;
  const isKnown = !given || !unit || given.toLowerCase() === unit.toLowerCase();
  if (!isKnown && !UNITS.some((line) => line.includes(given.toLowerCase()) && line.includes(unit))) return undefined;
  return [number.replace(',', '.'), given].filter(Boolean).join(' ');
}

/** A day of the calendar: `2026-02-31` is none. */
function dateOf(text: string): string | undefined {
  const day = /^\d{4}-\d{2}-\d{2}(?!\d)/.exec(text)?.[0] ?? '';
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day) && !day.startsWith('0000') ? day : undefined;
}

/** One value as an import reads it for the attribute's type; undefined where it is none. */
function written(text: string, { type, unit }: Attribute): string | undefined {
  switch (type) {
    case 'text':
    case 'select':
      return plainText(text, TEXT_CHARS) || undefined;
    case 'identifier':
      return plainText(text, 200) || undefined;
    case 'richText':
      return text;
    case 'number':
      return /^-?\d+(?:[.,]\d+)?$/.test(text) ? text.replace(',', '.') : undefined;
    case 'integer':
      return /^-?\d{1,15}$/.test(text) ? text : undefined;
    case 'numberWithUnit':
      return measure(text, unit);
    case 'boolean':
      if (YES.includes(text.toLowerCase())) return 'true';
      return NO.includes(text.toLowerCase()) ? 'false' : undefined;
    case 'date':
      return dateOf(text);
    default:
      return undefined;
  }
}

/** Several values of one language as one text. */
function joined(texts: string[], attribute: Attribute): string | undefined {
  const parts = texts.map((text) => written(text, attribute));
  if (parts.includes(undefined)) return undefined;
  const values = [...new Set(parts as string[])];
  if (attribute.type === 'select') {
    if (values.some((value) => /^\[/.test(value) || (attribute.multiple && value.includes('|')))) return undefined;
    return attribute.multiple || values.length === 1 ? values.join('|') : undefined;
  }
  const text = values.join(', ');
  return values.length === 1 || (attribute.type === 'text' && text.length <= TEXT_CHARS) ? text : undefined;
}

function cellOf(texts: string[], attribute: Attribute): string | undefined {
  const cell = joined(texts, attribute);
  return cell !== undefined && cell.length <= CELL_CHARS ? cell : undefined;
}

/**
 * The cells of one attribute by their column names; undefined where a value does not fit it or is in no language of the project. A value without a language
 * holds in each of the project's; an attribute kept once takes it, else the first language of the project that has one.
 */
export function cellsOf(attribute: Attribute, said: Said, languages: readonly string[]): Record<string, string> | undefined {
  const column = PLAIN_COLUMNS.has(attribute.key) ? `attribute:${attribute.key}` : attribute.key;
  if (!attribute.perLanguage) {
    const texts = said.get('') ?? languages.map((language) => saidIn(said, language)).find(Boolean) ?? [...said.values()][0];
    const cell = texts && cellOf(texts, attribute);
    return cell === undefined ? undefined : { [column]: cell };
  }
  const cells: Record<string, string> = {};
  for (const language of languages) {
    const texts = saidIn(said, language);
    if (!texts) continue;
    const cell = cellOf(texts, attribute);
    if (cell === undefined) return undefined;
    cells[`${column}.${language}`] = cell;
  }
  // Said in none of the project's languages.
  if (said.size > 0 && Object.keys(cells).length === 0) return undefined;
  return cells;
}
