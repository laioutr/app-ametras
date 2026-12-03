import { ProductVariantStockLevelsLink } from '../../../shared/tokens/stock';
import { isEnabled } from '../../lib/config';
import { stockLevelIdOf } from '../../lib/stock';
import { parseVariantId } from '../../lib/variant-id';
import { defineAmetrasLink } from '../../middleware/defineAmetras';

// The stores come from the settings, so the link needs no MÖVE call; the stock level resolver reads the stock.
export default defineAmetrasLink({
  implements: ProductVariantStockLevelsLink,
  cache: { ttl: '60s' },
  run: ({ entityIds, context }) => {
    const { config } = context.ametras;
    if (!isEnabled(config, 'stock')) return { links: [] };
    const stores = config.stores ?? [];

    return {
      links: entityIds.map((variantId) => {
        if (!parseVariantId(variantId)) {
          console.warn(`[ametras] stock levels: left out variant "${variantId}", whose id is no MÖVE article id (NNNNNNN-NN).`);
          return { sourceId: variantId, targetIds: [] };
        }
        return { sourceId: variantId, targetIds: stores.map((store) => stockLevelIdOf(variantId, store.key)) };
      }),
    };
  },
});
