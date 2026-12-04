import { OrderItemsLink } from '@laioutr-core/canonical-types/ecommerce';
import { isEnabled } from '../../lib/config';
import { orderPositions, ownedOrder } from '../../lib/customer-orders';
import { orderItemIdOf } from '../../lib/order';
import { mapWithConcurrency, MOEVE_CONCURRENCY } from '../../lib/per-variant';
import { defineAmetrasLink } from '../../middleware/defineAmetras';

export default defineAmetrasLink({
  implements: OrderItemsLink,
  // Below the default, so a commerce app installed beside this one keeps the orders unless the project picks MÖVE.
  order: -10,
  run: async ({ entityIds, context }) => {
    const { ametras } = context;
    if (!isEnabled(ametras.config, 'orders')) return { links: [] };

    // Ownership is checked for every order before any position is read, and is never softened.
    await Promise.all(entityIds.map((orderId) => ownedOrder(ametras, orderId)));
    const links = await mapWithConcurrency(entityIds, MOEVE_CONCURRENCY, async (orderId) => {
      try {
        const positions = await orderPositions(ametras, orderId);
        return { sourceId: orderId, targetIds: positions.map((position) => orderItemIdOf(orderId, position.positionNumber)) };
      } catch (error) {
        console.warn(`[ametras] orders: left out the items of order "${orderId}": ${(error as Error)?.message ?? String(error)}`);
        return { sourceId: orderId, targetIds: [] };
      }
    });
    return { links };
  },
});
