import { amountCell, minorUnitsOf } from './minorUnits';
import { priceOn, type PriceToday } from './priceToday';
import { type Standing, standingPrices } from './standingPrices';
import type { ArticleService } from '../articles/articleService';
import type { Node } from '../moeve/envelope';
import type { PriceList, ProductrClient } from '../productr/client';
import type { PriceLists } from './priceLists';
import type { TaskLogger } from '@laioutr-core/core-types/tasks';
import { skuOf } from '../articles/articleNumber';
import { nodeOf, nodesOf } from '../moeve/envelope';
import { dayOf } from '../moeve/time';
import { nameSome } from '../nameSome';
import { ProductrConflict } from '../productr/productrConflict';
import { ProductrRefusal } from '../productr/productrRefusal';
import { importProducts, type PreparedProduct } from '../products/importProducts';

/** A run ends by itself before the task's hour is over, which would leave no word of what it did not reach. */
const BUDGET_MS = 45 * 60_000;

export interface PriceOptions {
  lists: PriceLists;
  since: Date;
  /** Whether `since` reaches back to the first price, so that none at all is a mistake. */
  isEverything: boolean;
  now?: Date;
  signal?: AbortSignal;
  pollMs?: number;
  budgetMs?: number;
}

/**
 * Writes what each article costs today into Productr's price lists, for the articles it holds. An advertised price goes to
 * the sale list with its end. An advertised or recommended price is taken off its list once MÖVE no longer has it.
 */
export async function syncPrices(
  { articles: service, productr }: { articles: ArticleService; productr: ProductrClient },
  log: TaskLogger,
  { lists, since, isEverything, now = new Date(), signal, pollMs, budgetMs = BUDGET_MS }: PriceOptions
) {
  const done = {
    articles: 0,
    changed: 0,
    salePrices: 0,
    takenOff: 0,
    refused: 0,
    unreadable: 0,
    withoutPrice: 0,
    disputed: 0,
    notInProductr: 0,
  };
  const end = Date.now() + budgetMs;
  const today = dayOf(now);
  const report = nameSome(log);
  const standing = standingPrices(productr);
  const problems: string[] = [];

  /** The amount for a list; what is no price is left out and named. */
  function unitsFor(list: PriceList | undefined, amount: string | undefined, sku: string): number | undefined {
    if (!list || amount === undefined) return undefined;
    const units = minorUnitsOf(amount, list.currency);
    if (units === undefined) {
      done.unreadable += 1;
      report('A price of an article cannot be read and is not taken over', { article: sku, list: list.key });
    }
    return units;
  }

  async function settle(sku: string, variantId: string, list: PriceList, wanted: Standing | undefined) {
    try {
      if (await standing.settle(list, variantId, wanted)) done[wanted ? 'salePrices' : 'takenOff'] += 1;
    } catch (error) {
      if (!(error instanceof ProductrRefusal || error instanceof ProductrConflict)) throw error;
      done.refused += 1;
      const reason = error instanceof ProductrRefusal ? error.reason : 'changed meanwhile';
      report('Productr refused a price', { article: sku, list: list.key, reason });
    }
  }

  /** What the import cannot do for an article: its sale price, and a recommended one MÖVE no longer has. */
  async function settleBoth(sku: string, variantId: string, { sale, recommended }: PriceToday) {
    if (lists.sale) {
      const amount = unitsFor(lists.sale, sale?.amount, sku);
      // One that cannot be read ends the one before, which would be charged for good.
      await settle(sku, variantId, lists.sale, sale && amount !== undefined ? { amount, validTo: sale.validTo } : undefined);
    }
    // Read at midnight alone: an article without one is common, and each hour would read the whole list for it.
    if (isEverything && lists.recommended && recommended === undefined) await settle(sku, variantId, lists.recommended, undefined);
  }

  async function takePage(entries: readonly Node[]) {
    const page = new Map<string, Node>();
    for (const entry of entries) {
      const sku = skuOf(nodeOf(entry.articleInformation) ?? {});
      if (sku !== undefined) page.set(sku, entry);
    }
    done.articles += page.size;
    const linked = await productr.linkedVariants([...page.keys()]);
    done.notInProductr += page.size - linked.size;
    const prepared: PreparedProduct[] = [];
    const priced: Parameters<typeof settleBoth>[] = [];
    for (const [sku, variantId] of linked) {
      const price = priceOn(today, nodesOf(page.get(sku)?.price));
      if (price.isUnreadable) {
        done.unreadable += 1;
        report('The days of a price of an article cannot be read; its prices stay as they are', { article: sku });
        continue;
      }
      if (lists.regular && price.regular === undefined) {
        done.withoutPrice += 1;
        report('MÖVE has no price of an article for today; the one in Productr stays', { article: sku });
      }
      if (price.isDisputed) {
        done.disputed += 1;
        report('MÖVE has several prices of an article for today; the one that began last is taken', { article: sku });
      }
      const cells: Record<string, string> = {};
      for (const kind of ['regular', 'recommended'] as const) {
        const list = lists[kind];
        const units = unitsFor(list, price[kind], sku);
        // Every price is read at midnight, and nearly all are as they were: an import for them would take the run's time.
        const isThere = isEverything && list && units !== undefined && (await standing.holds(list, variantId, units));
        if (list && units !== undefined && !isThere) cells[`price:${list.key}`] = amountCell(units, list.currency);
      }
      if (Object.keys(cells).length > 0) prepared.push({ externalId: sku, rows: [{ variant_id: variantId, external_id: sku, ...cells }] });
      priced.push([sku, variantId, price]);
    }
    if (prepared.length > 0) {
      const run = await importProducts(productr, prepared, { attributesOf: async () => undefined, report, signal, pollMs });
      if (run.ignored.size > 0) problems.push(`Productr has no place for the column ${[...run.ignored].join(', ')}.`);
      done.changed += run.changed;
      done.refused += run.refused + run.valuesLeftOut;
    }
    for (const one of priced) await settleBoth(...one);
  }

  for await (const entries of service.prices(since)) {
    if (Date.now() >= end) {
      problems.push('There are more prices than a run gets through. Those not reached stay as they are in Productr.');
      break;
    }
    await takePage(entries);
  }
  if (isEverything && done.articles === 0) problems.push('MÖVE has no price at all for this store. Check the setting Store.');
  // Failed on purpose, so that a person hears of a price that is no longer MÖVE's.
  const stale = done.refused + done.unreadable + done.withoutPrice;
  if (stale > 0) problems.push(`Some prices are not as MÖVE has them until a person sees to it: ${stale}. The log names them and why.`);
  if (problems.length > 0) throw new Error([...new Set(problems)].join(' '));
  return done;
}
