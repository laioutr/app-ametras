import { importStock } from './importStock';
import { keyOf, moeveStock, ownRows, type StoreStock } from './moeveStock';
import type { MoeveClient } from '../moeve/client';
import type { ProductrClient } from '../productr/client';
import type { StockStore } from './stockStores';
import type { TaskLogger } from '@laioutr-core/core-types/tasks';
import { inParts } from '../inParts';
import { nameSome } from '../nameSome';
import { type Article, articleOf } from '../orders/article';
import { digitsOf } from '../orders/moeveAmount';

/** Written together, soon after they were read; a session of MÖVE's lasts as long. */
const ARTICLES_AT_ONCE = 1500;
/**
 * A run ends by itself before the task's hour is over, which would leave no word of what it did not reach. What it has read
 * by then is still written, for which Productr may take a quarter of an hour.
 */
const BUDGET_MS = 40 * 60 * 1000;

interface Held extends Article {
  id: string;
  sku: string;
}

/** The whole units a store can sell, or NaN where MÖVE's figure cannot be read. */
function availableIn(rows: readonly StoreStock[], store: StockStore, decimalPoint: boolean): number {
  const available = ownRows(rows, store).reduce((sum, { availableStock }) => sum + digitsOf(availableStock?.trim(), decimalPoint), 0);
  return Math.max(0, Math.floor(available / 100));
}

interface StockOptions {
  stores: readonly StockStore[];
  decimalPoint: boolean;
  signal?: AbortSignal;
  pollMs?: number;
  budgetMs?: number;
  atOnce?: number;
}

/**
 * Writes what MÖVE can sell of each article into Productr's stock sources. MÖVE names no changes, so every variant whose
 * SKU is an article is asked for; only what differs from Productr is written. A quantity MÖVE gave no answer on stays as it
 * is. An article is sold out only once MÖVE showed stock of the store and, asked in a way that leaves no doubt, none of it.
 */
export async function syncStock(
  { moeve, productr }: { moeve: MoeveClient; productr: ProductrClient },
  log: TaskLogger,
  { stores, decimalPoint, signal, pollMs, budgetMs = BUDGET_MS, atOnce = ARTICLES_AT_ONCE }: StockOptions
) {
  const done = { articles: 0, noArticle: 0, changed: 0, refused: 0, unanswered: 0, refusedByMoeve: 0, unreadable: 0 };
  const end = Date.now() + budgetMs;
  const report = nameSome(log);
  const storeKeys = [...new Set(stores.map(({ storeKey }) => storeKey))];
  const sources = [...new Set(stores.map(({ source }) => source))];
  const inMoeve = moeveStock(moeve, { stores, end, report });
  let readable = 0;

  /** Articles asked for before MÖVE showed any stock of a store of theirs. */
  const early: { article: Held; unsure: StockStore[] }[] = [];

  async function take(held: readonly Held[]) {
    const answers = await inMoeve.of(
      held.flatMap(({ itemNumber, itemVersion }) => storeKeys.map((storeKey) => ({ itemNumber, itemVersion, storeKey })))
    );
    const inProductr = await productr.stockOf(held.map(({ sku }) => sku));
    const rows: { sku: string; cells: string[] }[] = [];
    for (const one of held) {
      const { id, sku, ...article } = one;
      const isIn = (keys: ReadonlySet<string>) => (store: StockStore) => keys.has(keyOf(article, store.storeKey));
      const unsure = stores.filter((store) => !inMoeve.seen.has(store) || isIn(answers.unsure)(store));
      if (unsure.length > 0) early.push({ article: one, unsure });
      const before = inProductr.get(sku);
      const cells = sources.map((source) => {
        const ofSource = stores.filter((store) => store.source === source);
        // A part of a sum would be too little.
        if (ofSource.some((store) => unsure.includes(store))) return '';
        if (ofSource.some(isIn(answers.refused))) {
          done.refusedByMoeve += 1;
          return '';
        }
        if (ofSource.some(isIn(answers.unanswered))) {
          done.unanswered += 1;
          return '';
        }
        const units = ofSource.reduce(
          (sum, store) => sum + availableIn(answers.rows.get(keyOf(article, store.storeKey)) ?? [], store, decimalPoint),
          0
        );
        if (!Number.isSafeInteger(units)) {
          done.unreadable += 1;
          report('The stock of an article cannot be read and stays as it is. Check the setting Amounts with a decimal point', { sku });
          return '';
        }
        readable += 1;
        return before && units === (before.get(source) ?? 0) ? '' : String(units);
      });
      if (cells.some(Boolean)) rows.push({ sku, cells: [id, ...cells] });
    }
    if (rows.length === 0) return;
    const header = ['variant_id', ...sources.map((source) => `stock:${source}`)].join(',');
    const run = await importStock(productr, [header, ...rows.map(({ cells }) => cells.join(','))].join('\n'), { signal, pollMs });
    done.changed += run.changed;
    done.refused += run.failed;
    // Row 1 is the header.
    for (const { row, problem } of run.failures) report('Productr refused the stock of a variant', { sku: rows[row - 2]?.sku ?? '', reason: problem });
  }

  let waiting: Held[] = [];
  let isCutShort = false;
  for await (const variants of productr.variants()) {
    if (Date.now() >= end) {
      isCutShort = true;
      break;
    }
    for (const { id, sku } of variants) {
      const article = articleOf(sku ?? '');
      if (article) waiting.push({ id, sku: sku!, ...article });
      else done.noArticle += 1;
    }
    if (waiting.length < atOnce) continue;
    done.articles += waiting.length;
    await take(waiting);
    waiting = [];
  }
  done.articles += waiting.length;
  if (waiting.length > 0) await take(waiting);
  const again = early.filter(({ unsure }) => unsure.some((store) => inMoeve.seen.has(store))).map(({ article }) => article);
  for (const part of inParts(again, atOnce)) {
    if (Date.now() < end) await take(part);
    else isCutShort = true;
  }
  isCutShort ||= inMoeve.isCutShort();
  // Otherwise the settings would be blamed for it.
  inMoeve.finish();

  if (done.articles === 0 && !isCutShort) log.info('No variant in Productr has an article of MÖVE as its SKU, such as 0001234-01');
  // Failed on purpose, so that a person hears of it.
  const problems: string[] = [];
  const unseen = stores.filter((store) => !inMoeve.seen.has(store)).map(({ name }) => name);
  if (done.articles > 0 && unseen.length > 0) {
    problems.push(
      `MÖVE showed no stock of any article in store ${unseen.join(', ')}. What it fills in Productr stays as it is. Check the setting Stores with stock.`
    );
  }
  if (done.unreadable > 0 && readable === 0) {
    problems.push('No quantity of MÖVE can be read, so no stock was changed. Check the setting Amounts with a decimal point.');
  }
  const kept = done.refusedByMoeve + done.unreadable + done.refused;
  if (kept > 0) problems.push(`The stock of some articles stays as it is until a person sees to it: ${kept}. The log names them and why.`);
  if (inMoeve.hasGivenUp()) problems.push('MÖVE gave no answer on too many articles to ask for all of them again. Their stock stays as it is.');
  if (isCutShort) problems.push('There are more articles than a run gets through. The stock of those not reached stays as it is.');
  if (problems.length > 0) throw new Error(problems.join(' '));
  return done;
}
