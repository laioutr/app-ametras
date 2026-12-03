import { OrderItemAmetrasScheduling } from '../../../shared/tokens/order';
import { isEnabled } from '../../lib/config';
import { ownedOrderItems } from '../../lib/customer-orders';
import { orderItemSchedulingOf } from '../../lib/order';
import { defineAmetrasComponentResolver } from '../../middleware/defineAmetras';

export default defineAmetrasComponentResolver({
  entityType: 'OrderItem',
  label: 'Ametras MÖVE delivery scheduling',
  provides: [OrderItemAmetrasScheduling],
  resolve: async ({ entityIds, context, $entity }) => {
    const { ametras } = context;
    const { config } = ametras;
    if (!isEnabled(config, 'orders')) return { entities: [] };

    const { items, notFound } = await ownedOrderItems(ametras, entityIds);
    const entities = items.flatMap(({ id, position, head, positions }) => {
      try {
        return [$entity({ id, ametrasScheduling: orderItemSchedulingOf(position, head, positions, config) })];
      } catch (error) {
        console.warn(`[ametras] orders: left out the scheduling of order item "${id}": ${(error as Error)?.message ?? String(error)}`);
        return [];
      }
    });
    return { entities, notFound };
  },
});
