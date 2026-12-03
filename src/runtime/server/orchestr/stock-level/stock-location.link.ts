import { StockLevelStockLocationLink } from '../../../shared/tokens/stock';
import { isEnabled } from '../../lib/config';
import { parseStockLevelId, stockLocationIdOf } from '../../lib/stock';
import { defineAmetrasLink } from '../../middleware/defineAmetras';

export default defineAmetrasLink({
  implements: StockLevelStockLocationLink,
  cache: { ttl: '60s' },
  run: ({ entityIds, context }) => {
    if (!isEnabled(context.ametras.config, 'stock')) return { links: [] };

    return {
      links: entityIds.flatMap((id) => {
        const level = parseStockLevelId(id);
        if (!level) {
          console.warn(`[ametras] stock location: left out stock level "${id}", whose id is not <variant id>@<store key>.`);
          return [];
        }
        return [{ sourceId: id, targetId: stockLocationIdOf(level.storeKey) }];
      }),
    };
  },
});
