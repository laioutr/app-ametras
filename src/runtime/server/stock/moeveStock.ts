import type { MoeveClient } from '../moeve/client';
import type { OutputOf } from '../moeve/operations';
import type { Article } from '../orders/article';
import type { StockStore } from './stockStores';
import { inParts } from '../inParts';
import { MoeveError } from '../moeve/moeveError';
import { MoeveFault } from '../moeve/moeveFault';
import { MoeveRefusal } from '../moeve/moeveRefusal';
import { silenceWatch } from '../moeve/silence';

/** MÖVE answers no more than the first of these at once. Where it answers a part badly, the smaller ones find the article. */
const PAIRS_PER_CALL = [30, 6, 1] as const;
/** The pairs looked at closer for stores MÖVE showed no stock of yet: a mistyped store would cost a call for each article. */
const LOOKED_AT_UNSEEN = 120;
/** The answers a run may lose on what was lost before. Each can take half a minute of the time the other articles need. */
const LOST_AGAIN = 20;

export type StoreStock = OutputOf<'fetchItemStores'>;
export interface Pair extends Article {
  storeKey: number;
}

export const keyOf = ({ itemNumber, itemVersion = 0 }: Partial<Article>, storeKey?: number) => `${itemNumber}-${itemVersion}@${storeKey}`;

/** What MÖVE lists of a store's own storehouses, whatever else it lists beside them. */
export const ownRows = (rows: readonly StoreStock[], { storeKey, location }: StockStore) =>
  rows
    .flatMap(({ outputStruct = [] }) => outputStruct)
    .filter((row) => row.numberOfStorehouseLocation === storeKey && (!location || row.storehouseLocationCode?.trim() === location));

/** What MÖVE said of some pairs, by `keyOf`. A pair in none of these was asked for alone or left out, and has no stock. */
export interface StockAnswers {
  rows: Map<string, StoreStock[]>;
  /** Nothing is known of them in this run. */
  unanswered: Set<string>;
  /** MÖVE answers for them badly even alone, and will again. */
  refused: Set<string>;
  /** Left out by MÖVE, for a store it showed no stock of by then. */
  unsure: Set<string>;
}

interface Bad {
  pairs: readonly Pair[];
  isRefused: boolean;
  /** MÖVE did not answer at all, as where an article takes it too long. */
  isLost?: boolean;
}

interface ReaderOptions {
  stores: readonly StockStore[];
  /** When to stop asking. */
  end: number;
  report: (message: string, fields: Record<string, string>) => void;
}

/** Asks MÖVE for its stock, over the parts of one run. */
export function moeveStock(moeve: MoeveClient, { stores, end, report }: ReaderOptions) {
  /** The stores MÖVE showed any stock of so far. A mistyped one would otherwise sell out the whole shop. */
  const seen = new Set<StockStore>();
  const watch = silenceWatch();
  let leftForUnseen = LOOKED_AT_UNSEEN;
  let hasLookedAtRefused = false;
  let leftForLost = LOST_AGAIN;
  let hasGivenUp = false;
  let isCutShort = false;

  const isSeen = ({ storeKey }: Pair) => [...seen].some((store) => store.storeKey === storeKey);

  /** Asks once. Answers what has to be asked in smaller parts. `wasLost` when an answer on these pairs was lost before. */
  async function ask(asked: readonly Pair[], answers: StockAnswers, isFirst: boolean, wasLost: boolean): Promise<Bad | undefined> {
    const left = new Map(asked.map((pair) => [keyOf(pair, pair.storeKey), pair]));
    const own = new Set(left.keys());
    let isNothingFound = false;
    let isForeign = false;
    try {
      const rows = await moeve.askAll('fetchItemStores', { inputStruct: [...asked] }, { onNothingFound: () => (isNothingFound = true) });
      watch.answered();
      for (const row of rows) {
        const key = keyOf(row, row.storeKey);
        if (!own.has(key)) {
          isForeign = true;
          continue;
        }
        left.delete(key);
        answers.rows.set(key, [...(answers.rows.get(key) ?? []), row]);
        for (const store of stores) if (row.storeKey === store.storeKey && ownRows([row], store).length > 0) seen.add(store);
      }
      // A foreign row may be about any of those left out.
      if (left.size === 0 || !(isForeign || isNothingFound || rows.length === 0)) return undefined;
      if (asked.length > 1) return { pairs: [...left.values()], isRefused: isForeign };
      if (isForeign) refuse(asked, answers, 'MÖVE answered for another article or store');
      return undefined;
    } catch (error) {
      if (!(error instanceof MoeveError || error instanceof MoeveRefusal)) throw error;
      const isLost = error instanceof MoeveError && !(error instanceof MoeveFault);
      // What was lost before is likely lost again, which does not speak for MÖVE being down.
      watch.failed(error, isLost && !wasLost);
      if (isLost) {
        if (wasLost) leftForLost -= 1;
        if (wasLost && asked.length === 1) {
          refuse(asked, answers, error.message);
          return undefined;
        }
        if (isFirst || asked.length > 1) return { pairs: asked, isRefused: true, isLost };
        for (const key of own) answers.unanswered.add(key);
        report('MÖVE gave no answer on the stock of some articles, which stays as it is until the next run', { reason: error.message });
        return undefined;
      }
      if (asked.length > 1) return { pairs: asked, isRefused: true };
      refuse(asked, answers, error.message);
      return undefined;
    }
  }

  function refuse(pairs: readonly Pair[], { refused }: StockAnswers, reason: string) {
    for (const pair of pairs) {
      refused.add(keyOf(pair, pair.storeKey));
      const article = `${String(pair.itemNumber).padStart(7, '0')}-${String(pair.itemVersion).padStart(2, '0')}`;
      report('MÖVE does not answer for the stock of an article, which stays as it is', { article, store: String(pair.storeKey), reason });
    }
  }

  /** Those of a part worth asking for in smaller ones; what becomes of the others is noted. */
  function worthAsking({ pairs, isRefused }: Bad, answers: StockAnswers): readonly Pair[] {
    if (isRefused) {
      // Where MÖVE refuses everything, one part shows it.
      if (watch.hasAnswer() || !hasLookedAtRefused) {
        hasLookedAtRefused = true;
        return pairs;
      }
      for (const pair of pairs) answers.unanswered.add(keyOf(pair, pair.storeKey));
      return [];
    }
    return pairs.filter((pair) => {
      if (isSeen(pair)) return true;
      leftForUnseen -= 1;
      if (leftForUnseen >= 0) return true;
      answers.unsure.add(keyOf(pair, pair.storeKey));
      return false;
    });
  }

  async function look(pairs: readonly Pair[], answers: StockAnswers, [size, ...smaller]: readonly number[], wasLost = false) {
    if (size === undefined) return;
    const bad: Bad[] = [];
    for (const part of inParts(pairs, size)) {
      if (Date.now() >= end) {
        isCutShort = true;
        for (const pair of part) answers.unanswered.add(keyOf(pair, pair.storeKey));
        continue;
      }
      if (wasLost && leftForLost <= 0) {
        hasGivenUp = true;
        for (const pair of part) answers.unanswered.add(keyOf(pair, pair.storeKey));
        continue;
      }
      const found = await ask(part, answers, size === PAIRS_PER_CALL[0], wasLost);
      if (found) bad.push(found);
    }
    for (const one of bad) await look(worthAsking(one, answers), answers, smaller, wasLost || one.isLost);
  }

  return {
    seen,
    isCutShort: () => isCutShort,
    /** Whether something lost was not asked for again. */
    hasGivenUp: () => hasGivenUp,
    /** Throws what went wrong where MÖVE answered nothing at all. */
    finish: () => watch.end(1),
    async of(pairs: readonly Pair[]): Promise<StockAnswers> {
      const answers: StockAnswers = { rows: new Map(), unanswered: new Set(), refused: new Set(), unsure: new Set() };
      await moeve.signIn({ anew: true });
      // Two SKUs may name one article.
      await look([...new Map(pairs.map((pair) => [keyOf(pair, pair.storeKey), pair])).values()], answers, PAIRS_PER_CALL);
      return answers;
    },
  };
}
