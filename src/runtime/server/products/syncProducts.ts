import { type Held, isOffered, offRow, productCodeOf, type ProductRow, type RowContext, rowOf } from './articleRow';
import { importProducts, type PreparedProduct } from './importProducts';
import type { ArticlePage, ArticleService } from '../articles/articleService';
import type { Node } from '../moeve/envelope';
import type { ProductrClient } from '../productr/client';
import type { TaskLogger } from '@laioutr-core/core-types/tasks';
import { skuOf } from '../articles/articleNumber';
import { baseDataOf } from '../articles/baseData';
import { sameKey } from '../articles/words';
import { syncCategories } from '../categories/syncCategories';
import { nodeOf } from '../moeve/envelope';
import { nameSome } from '../nameSome';
import { ProductrError } from '../productr/productrError';

/** A run ends by itself before the task's hour is over, which would leave no word of what it did not reach. */
const BUDGET_MS = 45 * 60_000;
/** Names one run lists in its log. */
const NAMED = 50;

/** A project's own mapping of one article, run before its row is sent. It changes `row` in place. */
export type MapProduct = (context: { article: unknown; row: ProductRow }) => void | Promise<void>;

export interface ProductOptions extends Pick<RowContext, 'family' | 'named'> {
  since: Date;
  /** Whether `since` reaches back to the first article, so that none at all is a mistake. */
  isEverything: boolean;
  mapProduct?: MapProduct;
  signal?: AbortSignal;
  pollMs?: number;
  budgetMs?: number;
}

/**
 * Takes MÖVE's categories and the articles changed since then over into Productr, each article as a product of its own. One
 * that is no longer sold online is switched off there, for a connected system deletes nothing.
 */
export async function syncProducts(
  { articles: service, productr }: { articles: ArticleService; productr: ProductrClient },
  log: TaskLogger,
  { family, named, since, isEverything, mapProduct, signal, pollMs, budgetMs = BUDGET_MS }: ProductOptions
) {
  const done = { articles: 0, created: 0, changed: 0, switchedOff: 0, refused: 0, valuesLeftOut: 0, unknownCategories: 0, unreadable: 0 };
  const end = Date.now() + budgetMs;
  const report = nameSome(log);
  const problems: string[] = [];
  const unplaced = new Set<string>();
  const ignored = new Set<string>();
  let stillOnSale = 0;

  const base = baseDataOf(await service.baseData());
  const languages = (await productr.fileColumns()).locales;
  const categories = await syncCategories(productr, log, base.hierarchies, languages).catch((error: unknown) => {
    // The articles do not wait for it: without a category they are in the shop all the same.
    if (!(error instanceof ProductrError)) throw error;
    problems.push(`The categories were not taken over: ${error.message}`);
    return undefined;
  });
  if (categories) log.info('Categories taken over', categories.done);
  const context: RowContext = {
    base,
    family,
    named,
    languages,
    categories: categories?.keys ?? new Set(),
  };

  /** The attributes of the family a person moved a product to, by its id. */
  const families = new Map<string, Promise<ReadonlySet<string> | undefined>>();
  async function attributesOf({ externalId }: PreparedProduct) {
    const productId = await productr.productIdOf(externalId, productCodeOf(externalId));
    const familyId = productId && (await productr.familyIdOf(productId));
    if (!familyId) return undefined;
    const read = async () => {
      const { attributes, attributesMore } = await productr.family(familyId);
      // Cut, it does not tell what the family lacks; Productr then names it a column at a time.
      return attributesMore ? undefined : new Set(attributes.map(({ key }) => sameKey(key)));
    };
    const keys = families.get(familyId) ?? read();
    families.set(familyId, keys);
    return keys;
  }

  async function preparedOf(sku: string, article: Node, held: Held): Promise<PreparedProduct | undefined> {
    const { row, unfit, unplaced: names, unknownCategories } = rowOf(sku, article, held, context);
    for (const name of names) unplaced.add(name);
    done.unknownCategories += unknownCategories;
    done.valuesLeftOut += unfit.length;
    if (unfit.length > 0) report('Values that do not fit their attribute were left out', { article: sku, attributes: unfit.join(', ') });
    try {
      await mapProduct?.({ article, row });
      if (Object.values(row).some((cell) => typeof cell !== 'string')) throw new TypeError('it wrote a cell that is no text');
    } catch (error) {
      done.refused += 1;
      const reason = error instanceof Error ? error.message : 'unknown';
      report("The project's own mapping failed for an article, which is left out", { article: sku, reason });
      return undefined;
    }
    return { externalId: sku, rows: [row] };
  }

  async function takePage({ articles, unlisted }: ArticlePage) {
    /** By SKU: what MÖVE lists, or undefined for what the shop no longer sells. */
    const page = new Map<string, Node | undefined>();
    for (const article of [...unlisted, ...articles]) {
      const sku = skuOf(nodeOf(article.articleId) ?? article);
      if (sku === undefined) done.unreadable += 1;
      else page.set(sku, 'articleId' in article && isOffered(article) ? article : undefined);
    }
    done.articles += page.size;
    const skus = [...page.keys()];
    const linked = await productr.linkedVariants(skus);
    const bySku = await productr.heldSkus(skus.filter((sku) => !linked.has(sku)));

    const heldAs = (sku: string): Held => {
      if (linked.has(sku)) return 'linked';
      return bySku.has(sku) ? 'sku' : undefined;
    };

    const prepared: PreparedProduct[] = [];
    const isOff = new Set<string>();
    for (const [sku, article] of page) {
      if (article) {
        const ready = await preparedOf(sku, article, heldAs(sku));
        if (ready) prepared.push(ready);
      } else if (linked.has(sku)) {
        prepared.push({ externalId: sku, rows: [offRow(sku)] });
        isOff.add(sku);
      }
    }
    if (prepared.length === 0) return;
    const run = await importProducts(productr, prepared, { attributesOf, report, signal, pollMs });
    for (const column of run.ignored) ignored.add(column);
    done.created += run.created;
    done.changed += run.changed;
    done.refused += run.refused;
    done.valuesLeftOut += run.valuesLeftOut;
    const switched = prepared.filter(({ externalId, rows }) => isOff.has(externalId) && rows.length > 0).length;
    done.switchedOff += switched;
    stillOnSale += isOff.size - switched;
  }

  for await (const page of service.articles(since)) {
    if (Date.now() >= end) {
      problems.push('There are more articles than a run gets through. Those not reached stay as they are in Productr.');
      break;
    }
    await takePage(page);
  }

  const listed = (names: Set<string>) => ({ count: names.size, names: [...names].slice(0, NAMED).join(', ') });
  if (unplaced.size > 0) log.warn('No attribute of the family is for these texts, properties and measures of MÖVE', listed(unplaced));
  if (ignored.size > 0) log.warn('Productr has no place for these columns', listed(ignored));
  if (done.unreadable > 0) log.warn('Articles whose number cannot be read were left out', { count: done.unreadable });
  if (isEverything && done.articles === 0) problems.push('MÖVE lists no article at all for this store. Check the setting Store.');
  if (stillOnSale > 0)
    problems.push(`Productr did not switch off articles the shop no longer sells: ${stillOnSale}. They stay on sale; the log names them.`);
  if (problems.length > 0) throw new Error(problems.join(' '));
  return done;
}
