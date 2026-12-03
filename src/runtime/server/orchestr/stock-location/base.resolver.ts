import { StockLocationBase } from '@laioutr-core/canonical-types/entity/stock-location';
import { isEnabled } from '../../lib/config';
import { stockLocationIdOf, stockLocationOf } from '../../lib/stock';
import { defineAmetrasComponentResolver } from '../../middleware/defineAmetras';

export default defineAmetrasComponentResolver({
  entityType: 'StockLocation',
  label: 'Ametras MÖVE stores',
  provides: [StockLocationBase],
  // Read from the settings, so a renamed store shows within the hour.
  cache: { ttl: '1h' },
  resolve: ({ entityIds, context, $entity }) => {
    const { config } = context.ametras;
    if (!isEnabled(config, 'stock')) return { entities: [] };
    const stores = new Map((config.stores ?? []).map((store) => [stockLocationIdOf(store.key), store]));

    const notFound = entityIds.filter((id) => !stores.has(id));
    const entities = entityIds.flatMap((id) => {
      const store = stores.get(id);
      return store ? [$entity({ id, base: stockLocationOf(store) })] : [];
    });
    return { entities, notFound };
  },
});
