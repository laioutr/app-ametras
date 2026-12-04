import { ProductVariantStockLevelsLink } from '../../../shared/tokens/stock';
import { isEnabled } from '../../lib/config';
import { articlesOf } from '../../lib/per-variant';
import { stockLevelIdOf } from '../../lib/stock';
import { defineAmetrasLink } from '../../middleware/defineAmetras';

// The stores come from the settings, so the link needs no MÖVE call; the stock level resolver reads the stock.
export default defineAmetrasLink({
  implements: ProductVariantStockLevelsLink,
  cache: { ttl: '60s' },
  run: ({ entityIds, context }) => {
    const { config } = context.ametras;
    if (!isEnabled(config, 'stock')) return { links: [] };
    const stores = config.stores ?? [];
    const articles = new Set(articlesOf('stock levels', entityIds).map((article) => article.variantId));

    return {
      links: entityIds.map((variantId) => ({
        sourceId: variantId,
        targetIds: articles.has(variantId) ? stores.map((store) => stockLevelIdOf(variantId, store.key)) : [],
      })),
    };
  },
});
