import { importStock } from './importStock';
import type { MoeveClient } from '../moeve/client';
import type { OutputOf } from '../moeve/operations';
import type { ProductrClient } from '../productr/client';
import type { StockStore } from './stockStores';
import type { TaskLogger } from '@laioutr-core/core-types/tasks';
import { inParts } from '../inParts';
import { MoeveError } from '../moeve/moeveError';
import { MoeveRefusal } from '../moeve/moeveRefusal';
import { silenceWatch } from '../moeve/silence';
import { nameSome } from '../nameSome';
import { type Article, articleOf } from '../orders/article';
import { digitsOf } from '../orders/moeveAmount';

/** MÖVE answers no more pairs of an article and a store at once. */
const PAIRS_PER_CALL = 30;
/** Written together, soon after they were read; a session of MÖVE's lasts as long. */
const ARTICLES_AT_ONCE = 1500;
/** A run ends by itself before the task's hour is over, which would leave no word of what it did not reach. */
const BUDGET_MS = 50 * 60 * 1000;

type StoreStock = OutputOf<'fetchItemStores'>;
interface Held extends Article {
  id: string;
  sku: string;
}
interface Pair extends Article {
  storeKey: number;
}

const keyOf = ({ itemNumber, itemVersion = 0 }: Partial<Article>, storeKey?: number) => `${itemNumber}-${itemVersion}@${storeKey}`;

/** What MÖVE lists of a store's own storehouses, whatever else it lists beside them. */
const ownRows = (rows: readonly StoreStock[], { storeKey, location }: StockStore) =>
  rows
    .flatMap(({ outputStruct = [] }) => outputStruct)
    .filter((row) => row.numberOfStorehouseLocation === storeKey && (!location || row.storehouseLocationCode?.trim() === location));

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
 * is. An article is sold out only once MÖVE was seen to know the store and said nothing of the article itself.
 */
export async function syncStock(
  { moeve, productr }: { moeve: MoeveClient; productr: ProductrClient },
  log: TaskLogger,
  { stores, decimalPoint, signal, pollMs, budgetMs = BUDGET_MS, atOnce = ARTICLES_AT_ONCE }: StockOptions
) {
  const done = { articles: 0, noArticle: 0, changed: 0, refused: 0, unanswered: 0, unreadable: 0 };
  const end = Date.now() + budgetMs;
  const report = nameSome(log);
  const watch = silenceWatch();
  const storeKeys = [...new Set(stores.map(({ storeKey }) => storeKey))];
  const sources = [...new Set(stores.map(({ source }) => source))];
  /** The stores MÖVE showed any stock of so far. A mistyped one would otherwise sell out the whole shop. */
  const seen = new Set<StockStore>();
  let readable = 0;

  async function stockOf(pairs: readonly Pair[]) {
    const answers = new Map<string, StoreStock[]>();
    const unanswered = new Set<string>();

    /** Those of the pairs MÖVE left out, where it said nothing at all. */
    async function ask(asked: readonly Pair[]): Promise<readonly Pair[]> {
      try {
        const rows = await moeve.askAll('fetchItemStores', { inputStruct: [...asked] });
        watch.answered();
        const missing = new Set(asked.map((pair) => keyOf(pair, pair.storeKey)));
        let isForeign = false;
        for (const row of rows) {
          const key = keyOf(row, row.storeKey);
          isForeign ||= !missing.delete(key) && !answers.has(key);
          answers.set(key, [...(answers.get(key) ?? []), row]);
          for (const store of stores) if (row.storeKey === store.storeKey && ownRows([row], store).length > 0) seen.add(store);
        }
        if (isForeign) {
          // It may be about any of those left out.
          for (const key of missing) unanswered.add(key);
          report('MÖVE answered for an article or a store it was not asked for. The articles it left out stay as they are', {});
        }
        return rows.length === 0 ? asked : [];
      } catch (error) {
        if (!(error instanceof MoeveError || error instanceof MoeveRefusal)) throw error;
        watch.failed(error);
        for (const pair of asked) unanswered.add(keyOf(pair, pair.storeKey));
        report('MÖVE gave no answer on the stock of some articles, which stays as it is', { reason: error.message });
        return [];
      }
    }

    await moeve.signIn({ anew: true });
    const silent: Pair[] = [];
    for (const part of inParts(pairs, PAIRS_PER_CALL)) silent.push(...(await ask(part)));
    // One article MÖVE does not know may have kept its neighbours from an answer.
    const known = new Set([...seen].map(({ storeKey }) => storeKey));
    for (const pair of silent) if (known.has(pair.storeKey)) await ask([pair]);
    return { answers, unanswered };
  }

  /** Articles from before MÖVE showed any stock of a store of theirs. */
  const early: { article: Held; unseen: StockStore[] }[] = [];

  async function take(held: readonly Held[]) {
    const { answers, unanswered } = await stockOf(
      held.flatMap(({ itemNumber, itemVersion }) => storeKeys.map((storeKey) => ({ itemNumber, itemVersion, storeKey })))
    );
    const inProductr = await productr.stockOf(held.map(({ sku }) => sku));
    const rows: { sku: string; cells: string[] }[] = [];
    for (const one of held) {
      const { id, sku, ...article } = one;
      const unseen = stores.filter((store) => !seen.has(store));
      if (unseen.length > 0) early.push({ article: one, unseen });
      const before = inProductr.get(sku);
      const cells = sources.map((source) => {
        const ofSource = stores.filter((store) => store.source === source);
        // A part of a sum would be too little.
        if (ofSource.some((store) => unseen.includes(store))) return '';
        if (ofSource.some((store) => unanswered.has(keyOf(article, store.storeKey)))) {
          done.unanswered += 1;
          return '';
        }
        const units = ofSource.reduce(
          (sum, store) => sum + availableIn(answers.get(keyOf(article, store.storeKey)) ?? [], store, decimalPoint),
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
  const again = early.filter(({ unseen }) => unseen.some((store) => seen.has(store))).map(({ article }) => article);
  for (const part of inParts(again, atOnce)) await take(part);
  // Otherwise the settings would be blamed for it.
  watch.end(1);

  if (done.articles === 0 && !isCutShort) log.info('No variant in Productr has an article of MÖVE as its SKU, such as 0001234-01');
  // Failed on purpose, so that a person hears of it.
  const problems: string[] = [];
  const unseen = stores.filter((store) => !seen.has(store)).map(({ name }) => name);
  if (done.articles > 0 && unseen.length > 0) {
    problems.push(
      `MÖVE showed no stock of any article in store ${unseen.join(', ')}. What it fills in Productr stays as it is. Check the setting Stores with stock.`
    );
  }
  if (done.unreadable > 0 && readable === 0) {
    problems.push('No quantity of MÖVE can be read, so no stock was changed. Check the setting Amounts with a decimal point.');
  }
  if (isCutShort) problems.push('Productr has more products than a run gets through. The stock of those not reached stays as it is.');
  if (problems.length > 0) throw new Error(problems.join(' '));
  return done;
}
