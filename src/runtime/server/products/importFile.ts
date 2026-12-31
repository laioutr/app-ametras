import type { ProductrClient } from '../productr/client';
import type { ProductRow } from './articleRow';
import { importCsv, type ImportOptions } from '../productr/importCsv';

/** A file may have 10 MB, 50,000 rows and 400 columns. The commas of empty cells are not counted, so this stays well below. */
const FILE_BYTES = 5_000_000;
const FILE_ROWS = 5000;
const FILE_COLUMNS = 380;
/** Where Productr takes an apostrophe away, for it writes one there itself to keep a formula from starting. */
const GUARDED = /^'(?='*[\t\r\n=+\-@\uFF1D\uFF0B\uFF0D\uFF20])|(?<=[;\t\r\n])'(?='*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/g;

function cellOf(text = ''): string {
  // One control character or half of an emoji has Productr refuse the whole file.
  const clean = text.replace(/[^\P{Cc}\n\r\t]|\p{Cs}/gu, ' ').replace(GUARDED, "''");
  return /[",\n\r]/.test(clean) ? `"${clean.replaceAll('"', '""')}"` : clean;
}

export function csvOf(rows: readonly ProductRow[]): string {
  const header = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return [header.map(cellOf), ...rows.map((row) => header.map((column) => cellOf(row[column])))].map((line) => line.join(',')).join('\n');
}

/** Products in files Productr takes; one is never split over two. */
export function filesOf<P extends { rows: ProductRow[] }>(products: readonly P[]): P[][] {
  const files: P[][] = [];
  let bytes = 0;
  let count = 0;
  let columns = new Set<string>();
  for (const product of products) {
    const size = Buffer.byteLength(csvOf(product.rows));
    const named = product.rows.flatMap((row) => Object.keys(row));
    const together = new Set([...columns, ...named]);
    const fits = bytes + size <= FILE_BYTES && count + product.rows.length <= FILE_ROWS && together.size <= FILE_COLUMNS;
    const file = files.at(-1);
    if (file && fits) {
      file.push(product);
      [bytes, count, columns] = [bytes + size, count + product.rows.length, together];
    } else {
      files.push([product]);
      [bytes, count, columns] = [size, product.rows.length, new Set(named)];
    }
  }
  return files;
}

/** Has Productr import the rows and waits for the end. `ignored` are the columns it has no place for. */
export const importRows = (productr: ProductrClient, rows: readonly ProductRow[], options: ImportOptions = {}) =>
  importCsv(productr, csvOf(rows), options);
