import { StockLevelBase } from '@laioutr-core/canonical-types/entity/stock-level';
import type { MoeveClientOutput } from '../../moeve';
import { isEnabled } from '../../lib/config';
import { resolvePerVariant } from '../../lib/per-variant';
import { parseStockLevelId, stockLevelIdOf, stockLevelOf, storeOf } from '../../lib/stock';
import { defineAmetrasComponentResolver } from '../../middleware/defineAmetras';

// MÖVE answers `fetchItemStores` for at most this many stores per call.
const STORES_PER_CALL = 30;

export default defineAmetrasComponentResolver({
  entityType: 'StockLevel',
  label: 'Ametras MÖVE stock per store',
  provides: [StockLevelBase],
  cache: { ttl: '60s' },
  resolve: async ({ entityIds, context, $entity }) => {
    const { moeve, config } = context.ametras;
    if (!isEnabled(config, 'stock')) return { entities: [] };
    const stores = new Map((config.stores ?? []).map((store) => [store.key, store]));

    const storeKeysByVariant = new Map<string, number[]>();
    const notFound: string[] = [];
    for (const id of entityIds) {
      const level = parseStockLevelId(id);
      if (!level) {
        console.warn(`[ametras] stock levels: left out stock level "${id}", whose id is not <variant id>@<store key>.`);
      } else if (stores.has(level.storeKey)) {
        storeKeysByVariant.set(level.variantId, [...(storeKeysByVariant.get(level.variantId) ?? []), level.storeKey]);
      } else {
        notFound.push(id);
      }
    }

    const levels = await resolvePerVariant(
      'stock levels',
      [...storeKeysByVariant.keys()],
      async ({ variantId, itemNumber, itemVersion }) => {
        const storeKeys = storeKeysByVariant.get(variantId) ?? [];
        const lists: MoeveClientOutput<'fetchItemStores'>[] = [];
        for (let start = 0; start < storeKeys.length; start += STORES_PER_CALL) {
          const inputStruct = storeKeys.slice(start, start + STORES_PER_CALL).map((storeKey) => ({ itemNumber, itemVersion, storeKey }));
          lists.push(...(await moeve.call('fetchItemStores', { inputStruct })).output);
        }
        return storeKeys.map((storeKey) => {
          const store = stores.get(storeKey)!;
          // MÖVE answers each requested store with storehouse rows; only the store's own rows are its stock.
          const rows = lists
            .filter((list) => list.storeKey === storeKey)
            .flatMap((list) => list.outputStruct ?? [])
            .filter((row) => storeOf(row, [store]));
          return { id: stockLevelIdOf(variantId, storeKey), base: stockLevelOf(rows, store, config) };
        });
      }
    );

    return { entities: [...levels.values()].flat().map((level) => $entity(level)), notFound };
  },
});
