import { OrderAllQuery } from '@laioutr-core/canonical-types/ecommerce';
import { isEnabled } from '../../lib/config';
import { ownedOrders } from '../../lib/customer-orders';
import { newestFirst, orderIdOf } from '../../lib/order';
import { defineAmetrasQuery } from '../../middleware/defineAmetras';

// MÖVE pages by `loopId` only, not by offset, so the whole list is read and the page is cut from it.
export default defineAmetrasQuery({
  implements: OrderAllQuery,
  // Below the default, so a commerce app installed beside this one keeps the orders unless the project picks MÖVE.
  order: -10,
  run: async ({ context, pagination }) => {
    const { ametras } = context;
    if (!isEnabled(ametras.config, 'orders')) return { ids: [], total: 0 };

    const ids = newestFirst([...(await ownedOrders(ametras)).values()]).map(orderIdOf);
    return { ids: ids.slice(pagination.offset, pagination.offset + pagination.limit), total: ids.length };
  },
});
