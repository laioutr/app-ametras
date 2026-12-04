import { OrderByIdQuery, OrderNotFoundError } from '@laioutr-core/canonical-types/ecommerce';
import { isEnabled } from '../../lib/config';
import { ownedOrder } from '../../lib/customer-orders';
import { defineAmetrasQuery } from '../../middleware/defineAmetras';

export default defineAmetrasQuery({
  implements: OrderByIdQuery,
  // Below the default, so a commerce app installed beside this one keeps the orders unless the project picks MÖVE.
  order: -10,
  run: async ({ input, context }) => {
    const { ametras } = context;
    if (!isEnabled(ametras.config, 'orders')) throw new OrderNotFoundError(input.orderId);

    await ownedOrder(ametras, input.orderId);
    return { id: input.orderId };
  },
});
