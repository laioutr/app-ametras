import { filesOf, importRows } from './importFile';
import type { ProductrClient } from '../productr/client';
import type { ProductRow } from './articleRow';
import { sameKey } from '../articles/words';
import { ProductrConflict } from '../productr/productrConflict';
import { ProductrRefusal } from '../productr/productrRefusal';

/**
 * Productr names the first 20 failures of an import, so a page with more is sent again until all are known. The bound keeps
 * a page from taking a whole run.
 */
const ROUNDS = 100;
/** What makes a row the variant it is: without it the row would be another one, so it is refused instead. */
const NEEDED = new Set('variant_id sku external_id product_code family enabled'.split(' '));

export interface PreparedProduct {
  externalId: string;
  rows: ProductRow[];
}

export interface ImportOptions {
  /** The keys (`sameKey`) of the attributes of the family a product is in; undefined where it is not found. */
  attributesOf: (product: PreparedProduct) => Promise<ReadonlySet<string> | undefined>;
  report: (message: string, fields: Record<string, string>) => void;
  signal?: AbortSignal;
  pollMs?: number;
}

/** `attribute:sku` and `name.de` are the attributes sku and name. */
const attributeOf = (column: string) => sameKey(column.replace(/^attribute:/, '').split('.')[0]!);
const isAttribute = (column: string) => !NEEDED.has(column) && !/^(?:gtin|categories|slug(?:\..*)?|(?:price|stock):.*)$/.test(column);
/** What Productr says of a file it cannot read. Any other refusal is not about the file, and ends the run. */
const UNREADABLE =
  /(?:^|: )(?:unreadable|controlCharacter|encoding|tooLarge|tooManyRows|tooManyColumns|columnTwice|empty|mapping|wholeAndByLanguage|noIdentifier)$/;
/** Problems of one row, whose value may be right in another. */
const OF_ONE_ROW = new Set(['axisChanged', 'rowsDisagree']);
/** The record moved while Productr imported the row, by an order that was shipped for one. Nothing is wrong with the value. */
const PASSING = 'changed';
const PASSING_ROUNDS = 5;
/** Productr failed on the row for a reason of its own. */
const FAILED = 'error';

/**
 * Imports products and mends what Productr refuses: it writes a row whole or not at all, so one value it does not take
 * would cost the variant all others, and its switching off. The value is left out and the product sent again. What is
 * refused is taken out of the products' `rows`, so those left were taken.
 */
export async function importProducts(productr: ProductrClient, products: readonly PreparedProduct[], options: ImportOptions) {
  const { attributesOf, report, signal, pollMs } = options;
  const done = { created: 0, changed: 0, refused: 0, valuesLeftOut: 0, ignored: new Set<string>() };

  function refuse(product: PreparedProduct, row: ProductRow, problem: string, column: string | null) {
    product.rows = product.rows.filter((one) => one !== row);
    done.refused += 1;
    report('Productr refused an article', { article: product.externalId, problem, ...(column && { column }) });
  }

  /** Leaves out what the family of a product has no attribute for. */
  const trimmed = new Set<PreparedProduct>();
  async function trim(product: PreparedProduct) {
    if (trimmed.has(product)) return;
    trimmed.add(product);
    const known = await attributesOf(product);
    if (!known) return;
    for (const row of product.rows) {
      for (const name of Object.keys(row)) if (isAttribute(name) && !known.has(attributeOf(name))) delete row[name];
    }
  }

  /** Leaves out what the refusal is about; false when nothing can be. */
  async function mend(product: PreparedProduct, row: ProductRow, problem: string, column: string | null): Promise<boolean> {
    // A new variant is found by the EAN of another, and Productr then names what else differs: the SKU, or the code.
    const isOfAnother = (problem === 'identifiersDisagree' || problem === 'taken') && row.gtin !== undefined;
    const name = isOfAnother ? 'gtin' : column;
    if (name === null || NEEDED.has(name)) return false;
    if (problem === 'unknownAttribute') await trim(product);
    // Left out with another row of the same product already.
    if (row[name] === undefined) return true;
    const value = row[name];
    const isOfRow = name === 'gtin' || OF_ONE_ROW.has(problem);
    for (const one of isOfRow ? [row] : product.rows) if (one[name] === value) delete one[name];
    if (problem === 'unknownAttribute') return true;
    done.valuesLeftOut += 1;
    report('Productr did not take a value, and the rest was sent without it', { article: product.externalId, column: name, problem });
    return true;
  }

  async function send(file: PreparedProduct[]) {
    let left = file;
    let passing = 0;
    for (let round = 1; left.length > 0; round += 1) {
      const lines = left.flatMap((product) => product.rows.map((row) => ({ product, row })));
      const { run, ignored } = await importRows(
        productr,
        lines.map(({ row }) => row),
        { signal, pollMs }
      );
      for (const column of ignored) done.ignored.add(column);
      done.created += run.created;
      done.changed += run.changed;
      if (run.failed === 0) return;
      const failed = new Set<PreparedProduct>();
      const named = new Set<number>();
      let isMended = false;
      for (const { row: number, problem, column } of run.failures) {
        const line = lines[number - 2];
        // Productr may name several problems of one row; the next round tells of one that is left.
        if (!line || named.has(number)) continue;
        named.add(number);
        if (problem === PASSING || (problem === FAILED && round <= PASSING_ROUNDS)) {
          isMended = true;
          failed.add(line.product);
          continue;
        }
        if (round < ROUNDS && (await mend(line.product, line.row, problem, column))) {
          isMended = true;
          failed.add(line.product);
        } else refuse(line.product, line.row, problem, column);
      }
      // The next run brings the page again.
      if (run.failures.some(({ problem }) => problem === PASSING) && (passing += 1) > PASSING_ROUNDS) throw new ProductrConflict();
      const unnamed = run.failed - named.size;
      if (unnamed > 0 && (round >= ROUNDS || named.size === 0)) {
        done.refused += unnamed;
        report('Productr refused more articles than it names', { variants: String(unnamed) });
        return;
      }
      if (!isMended && unnamed === 0) return;
      // Those not named are likely of another family too, and would each cost a round.
      if (unnamed > 0 && run.failures.some(({ problem }) => problem === 'unknownAttribute'))
        for (const product of left) await trim(product);
      left = (unnamed > 0 ? left : [...failed]).filter(({ rows }) => rows.length > 0);
    }
  }

  /** A file Productr does not read at all is sent product by product, so that only the one it is about is left out. */
  async function sendApart(file: PreparedProduct[]) {
    try {
      await send(file);
    } catch (error) {
      if (!(error instanceof ProductrRefusal && UNREADABLE.test(error.reason))) throw error;
      const [product] = file;
      if (file.length > 1) for (const one of file) await sendApart([one]);
      else if (product) {
        done.refused += product.rows.length;
        product.rows = [];
        report('Productr did not read what was sent of an article', { article: product.externalId, reason: error.reason });
      }
    }
  }

  for (const file of filesOf(products)) await sendApart(file);
  return done;
}
