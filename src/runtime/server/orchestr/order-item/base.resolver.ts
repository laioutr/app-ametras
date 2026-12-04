import { OrderItemBase, OrderItemFulfillment } from '@laioutr-core/canonical-types/entity/order-item';
import { isEnabled } from '../../lib/config';
import { ownedOrderItems } from '../../lib/customer-orders';
import { orderItemBaseOf, orderItemFulfillmentOf } from '../../lib/order';
import { defineAmetrasComponentResolver } from '../../middleware/defineAmetras';

export default defineAmetrasComponentResolver({
  entityType: 'OrderItem',
  label: 'Ametras MÖVE order items',
  provides: [OrderItemBase, OrderItemFulfillment],
  // Below the default, so a commerce app installed beside this one keeps the orders unless the project picks MÖVE.
  order: -10,
  resolve: async ({ entityIds, context, $entity }) => {
    const { ametras } = context;
    const { config } = ametras;
    if (!isEnabled(config, 'orders')) return { entities: [] };

    const { items, notFound } = await ownedOrderItems(ametras, entityIds);
    const entities = items.flatMap(({ id, position }) => {
      try {
        return [$entity({ id, base: orderItemBaseOf(position, config), fulfillment: orderItemFulfillmentOf(position, config) })];
      } catch (error) {
        console.warn(`[ametras] orders: left out order item "${id}": ${(error as Error)?.message ?? String(error)}`);
        return [];
      }
    });
    return { entities, notFound };
  },
});
