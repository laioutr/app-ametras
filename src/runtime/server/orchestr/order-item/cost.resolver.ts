import { OrderItemCost } from '@laioutr-core/canonical-types/entity/order-item';
import { isEnabled } from '../../lib/config';
import { ownedOrderItems } from '../../lib/customer-orders';
import { orderItemCostOf } from '../../lib/order';
import { defineAmetrasComponentResolver } from '../../middleware/defineAmetras';

// Apart from the other item components, because a position whose total cannot be told has no cost at all.
export default defineAmetrasComponentResolver({
  entityType: 'OrderItem',
  label: 'Ametras MÖVE order item prices',
  provides: [OrderItemCost],
  // Below the default, so a commerce app installed beside this one keeps the orders unless the project picks MÖVE.
  order: -10,
  resolve: async ({ entityIds, context, $entity }) => {
    const { ametras } = context;
    const { config } = ametras;
    if (!isEnabled(config, 'orders')) return { entities: [] };

    const { items, notFound } = await ownedOrderItems(ametras, entityIds);
    const entities = items.flatMap(({ id, position }) => {
      try {
        const cost = orderItemCostOf(position, id, config);
        return cost ? [$entity({ id, cost })] : [];
      } catch (error) {
        console.warn(`[ametras] orders: left out the price of order item "${id}": ${(error as Error)?.message ?? String(error)}`);
        return [];
      }
    });
    return { entities, notFound };
  },
});
