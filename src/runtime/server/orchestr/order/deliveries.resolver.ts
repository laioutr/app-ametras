import { OrderDeliveries } from '@laioutr-core/canonical-types/entity/order';
import { isEnabled } from '../../lib/config';
import { orderPositions, ownedOrder } from '../../lib/customer-orders';
import { orderDeliveriesOf } from '../../lib/order';
import { mapWithConcurrency, MOEVE_CONCURRENCY } from '../../lib/per-variant';
import { defineAmetrasComponentResolver } from '../../middleware/defineAmetras';

// Apart from the head components, because the deliveries need the positions, which cost one MÖVE call per order.
export default defineAmetrasComponentResolver({
  entityType: 'Order',
  label: 'Ametras MÖVE deliveries',
  provides: [OrderDeliveries],
  // Below the default, so a commerce app installed beside this one keeps the orders unless the project picks MÖVE.
  order: -10,
  resolve: async ({ entityIds, context, $entity }) => {
    const { ametras } = context;
    const { config } = ametras;
    if (!isEnabled(config, 'orders')) return { entities: [] };

    // Ownership is checked for every order before any position is read, and is never softened.
    const orders = await Promise.all(entityIds.map(async (id) => ({ id, head: await ownedOrder(ametras, id) })));
    const entities = await mapWithConcurrency(orders, MOEVE_CONCURRENCY, async ({ id, head }) => {
      try {
        return [$entity({ id, deliveries: orderDeliveriesOf(head, id, await orderPositions(ametras, id), config) })];
      } catch (error) {
        console.warn(`[ametras] orders: left out the deliveries of order "${id}": ${(error as Error)?.message ?? String(error)}`);
        return [];
      }
    });
    return { entities: entities.flat() };
  },
});
