import { articleValuesOf } from './articleValues';
import { cellsOf } from './attributeCells';
import type { BaseData } from '../articles/baseData';
import type { Node } from '../moeve/envelope';
import type { FamilyModel } from './familyModel';
import { categoryKeyOf } from '../categories/categoryKey';
import { listOf, textOf } from '../moeve/envelope';

/** One variant in Productr's import, by column name. An empty or absent cell says nothing. */
export type ProductRow = Record<string, string>;

/** How Productr knows an article: by its link, by the SKU alone, or not at all. */
export type Held = 'linked' | 'sku' | undefined;

export interface RowContext {
  base: BaseData;
  family: FamilyModel;
  /** The attribute each thing of MÖVE goes to where the settings say so, by the `sameKey` of its name there. */
  named: ReadonlyMap<string, string>;
  languages: readonly string[];
  /** The keys of the categories Productr holds; one it does not would refuse the whole row. */
  categories: ReadonlySet<string>;
}

/** The code of the product an article is made as. */
export const productCodeOf = (sku: string) => `ametras-${sku}`;

/** The check digit of a GTIN: Productr refuses the whole row of a variant with a wrong one. */
export function isGtin(code: string): boolean {
  if (!/^(?:\d{8}|\d{12,14})$/.test(code)) return false;
  const digits = [...code].reverse().map(Number);
  return digits.reduce((sum, digit, at) => sum + digit * (at % 2 === 0 ? 1 : 3), 0) % 10 === 0;
}

/** MÖVE sends an EAN as a number, which has no zeros in front; none is 0 or nothing. */
const gtinOf = (ean: string) => (Number(ean) > 0 ? [ean, ean.padStart(8, '0'), ean.padStart(13, '0')].find(isGtin) : undefined);

/** Whether the shop sells the article: not where MÖVE deleted it, nor where it is only shown or sold after advice. */
export const isOffered = ({ active, onlineSalesFlag }: Node) =>
  textOf(active).trim() !== 'L' && ['', 'YES'].includes(textOf(onlineSalesFlag).trim());

/** Takes a product off sale; Productr keeps it. */
export const offRow = (sku: string): ProductRow => ({ external_id: sku, enabled: 'false' });

/** An article's row, and what was left out of it. */
export function rowOf(sku: string, article: Node, held: Held, { base, family, named, languages, categories }: RowContext) {
  const { values, unplaced } = articleValuesOf(article, { base, family, named });
  const unfit: string[] = [];
  const row: ProductRow = { external_id: sku };
  // A linked one goes by its link alone: a row with another SKU or EAN than Productr holds is refused whole.
  if (held !== 'linked') row.sku = sku;
  if (held === undefined) {
    const ean = textOf(article.ean).trim();
    const gtin = gtinOf(ean);
    if (gtin) row.gtin = gtin;
    else if (Number(ean) > 0) unfit.push('ean');
    Object.assign(row, { product_code: productCodeOf(sku), family: family.key });
  }
  row.enabled = 'true';
  const own = [...new Set(listOf(article.hierarchy).map((id) => categoryKeyOf(textOf(id).trim())))];
  const known = own.filter((key) => categories.has(key));
  if (known.length > 0) row.categories = known.join('|');
  for (const [key, said] of values) {
    const attribute = family.attributes.get(key);
    if (!attribute) continue;
    const cells = cellsOf(attribute, said, languages);
    if (cells) Object.assign(row, cells);
    else unfit.push(attribute.key);
  }
  return { row, unfit, unplaced, unknownCategories: own.length - known.length };
}
