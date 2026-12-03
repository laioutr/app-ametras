import { mapWithConcurrency, MOEVE_CONCURRENCY } from './per-variant';
import { parseStockLevelId, stockLevelOf, storeOf } from './stock';
import { parseVariantId } from './variant-id';
import type { AmetrasConfig } from './config';
import type { MoeveClient, MoeveClientOutput } from '../moeve';
import type { StockLevelBase } from '@laioutr-core/canonical-types/entity/stock-level';
import type { EntityComponentType } from '@laioutr-core/core-types/orchestr';

// MÖVE answers `fetchItemStores` for at most this many article and store pairs per call.
const PAIRS_PER_CALL = 30;

interface Pair {
  id: string;
  itemNumber: number;
  itemVersion: number;
  storeKey: number;
}

const pairKey = (pair: Pick<Pair, 'itemNumber' | 'itemVersion' | 'storeKey'>) => `${pair.itemNumber}-${pair.itemVersion}@${pair.storeKey}`;

/**
 * Reads the stock levels behind `ids` with `fetchItemStores`, which takes pairs of several articles and stores in one
 * call. A failing call costs only the stock levels it asked for; a pair MÖVE does not answer is an empty stock level.
 */
export const resolveStockLevels = async (
  moeve: MoeveClient,
  ids: readonly string[],
  config: AmetrasConfig
): Promise<{ entities: { id: string; base: EntityComponentType<typeof StockLevelBase> }[]; notFound: string[] }> => {
  const stores = new Map((config.stores ?? []).map((store) => [store.key, store]));
  const pairs = new Map<string, Pair>();
  const notFound: string[] = [];
  for (const id of ids) {
    const level = parseStockLevelId(id);
    if (!level) {
      console.warn(`[ametras] stock levels: left out stock level "${id}", whose id is not <variant id>@<store key>.`);
    } else if (stores.has(level.storeKey)) {
      const pair = { id, ...parseVariantId(level.variantId)!, storeKey: level.storeKey };
      pairs.set(pairKey(pair), pair);
    } else {
      notFound.push(id);
    }
  }

  const all = [...pairs.values()];
  const chunks = Array.from({ length: Math.ceil(all.length / PAIRS_PER_CALL) }, (_, index) =>
    all.slice(index * PAIRS_PER_CALL, (index + 1) * PAIRS_PER_CALL)
  );
  const answered = await mapWithConcurrency(
    chunks,
    MOEVE_CONCURRENCY,
    async (chunk): Promise<{ chunk: Pair[]; output?: MoeveClientOutput<'fetchItemStores'>[] }> => {
      try {
        const inputStruct = chunk.map(({ itemNumber, itemVersion, storeKey }) => ({ itemNumber, itemVersion, storeKey }));
        return { chunk, output: (await moeve.call('fetchItemStores', { inputStruct })).output };
      } catch (error) {
        const names = chunk.map((pair) => `"${pair.id}"`).join(', ');
        console.warn(`[ametras] stock levels: left out stock levels ${names}: ${(error as Error)?.message ?? String(error)}`);
        return { chunk };
      }
    }
  );

  const entities = answered.flatMap(({ chunk, output }) => {
    if (!output) return [];
    const answers = new Map<string, MoeveClientOutput<'fetchItemStores'>[]>();
    for (const list of output) answers.set(pairKey(list), [...(answers.get(pairKey(list)) ?? []), list]);
    return chunk.map((pair) => {
      const store = stores.get(pair.storeKey)!;
      // Only the store's own storehouse rows are its stock, whatever else MÖVE lists for it.
      const rows = (answers.get(pairKey(pair)) ?? []).flatMap((list) => list.outputStruct ?? []).filter((row) => storeOf(row, [store]));
      return { id: pair.id, base: stockLevelOf(rows, store, config) };
    });
  });

  return { entities, notFound };
};
