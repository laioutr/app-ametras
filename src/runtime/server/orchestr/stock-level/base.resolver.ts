import { StockLevelBase } from '@laioutr-core/canonical-types/entity/stock-level';
import { isEnabled } from '../../lib/config';
import { resolveStockLevels } from '../../lib/stock-levels';
import { defineAmetrasComponentResolver } from '../../middleware/defineAmetras';

export default defineAmetrasComponentResolver({
  entityType: 'StockLevel',
  label: 'Ametras MÖVE stock per store',
  provides: [StockLevelBase],
  cache: { ttl: '60s' },
  resolve: async ({ entityIds, context, $entity }) => {
    const { moeve, config } = context.ametras;
    if (!isEnabled(config, 'stock')) return { entities: [] };

    const { entities, notFound } = await resolveStockLevels(moeve, entityIds, config);
    return { entities: entities.map((level) => $entity(level)), notFound };
  },
});
