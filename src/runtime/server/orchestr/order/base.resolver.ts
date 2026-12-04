import { OrderAddresses, OrderBase, OrderState } from '@laioutr-core/canonical-types/entity/order';
import { OrderAmetrasDetails } from '../../../shared/tokens/order';
import { isEnabled } from '../../lib/config';
import { ownedOrder } from '../../lib/customer-orders';
import { orderAddressesOf, orderBaseOf, orderDetailsOf, orderStateOf } from '../../lib/order';
import { defineAmetrasComponentResolver } from '../../middleware/defineAmetras';

export default defineAmetrasComponentResolver({
  entityType: 'Order',
  label: 'Ametras MÖVE orders',
  provides: [OrderBase, OrderState, OrderAddresses, OrderAmetrasDetails],
  // Below the default, so a commerce app installed beside this one keeps the orders unless the project picks MÖVE.
  order: -10,
  resolve: async ({ entityIds, context, $entity }) => {
    const { ametras } = context;
    const { config } = ametras;
    if (!isEnabled(config, 'orders')) return { entities: [] };

    const heads = await Promise.all(entityIds.map((id) => ownedOrder(ametras, id)));
    const entities = entityIds.flatMap((id, index) => {
      const head = heads[index]!;
      try {
        return [
          $entity({
            id,
            base: orderBaseOf(head),
            state: orderStateOf(head, config),
            addresses: orderAddressesOf(head, id, config),
            ametrasDetails: orderDetailsOf(head, id, config),
          }),
        ];
      } catch (error) {
        console.warn(`[ametras] orders: left out order "${id}": ${(error as Error)?.message ?? String(error)}`);
        return [];
      }
    });
    return { entities };
  },
});
