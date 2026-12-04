import { OrderCost } from '@laioutr-core/canonical-types/entity/order';
import { isEnabled } from '../../lib/config';
import { ownedOrder } from '../../lib/customer-orders';
import { orderCostOf } from '../../lib/order';
import { defineAmetrasComponentResolver } from '../../middleware/defineAmetras';

// Apart from the other order components, because an order MÖVE has no invoice amount for has no cost at all.
export default defineAmetrasComponentResolver({
  entityType: 'Order',
  label: 'Ametras MÖVE order totals',
  provides: [OrderCost],
  // Below the default, so a commerce app installed beside this one keeps the orders unless the project picks MÖVE.
  order: -10,
  resolve: async ({ entityIds, context, $entity }) => {
    const { ametras } = context;
    const { config } = ametras;
    if (!isEnabled(config, 'orders')) return { entities: [] };

    const heads = await Promise.all(entityIds.map((id) => ownedOrder(ametras, id)));
    const entities = entityIds.flatMap((id, index) => {
      try {
        const cost = orderCostOf(heads[index]!, config);
        return cost ? [$entity({ id, cost })] : [];
      } catch (error) {
        console.warn(`[ametras] orders: left out the total of order "${id}": ${(error as Error)?.message ?? String(error)}`);
        return [];
      }
    });
    return { entities };
  },
});
