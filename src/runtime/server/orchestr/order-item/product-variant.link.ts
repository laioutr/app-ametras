import { OrderItemProductVariantLink } from '@laioutr-core/canonical-types/ecommerce';
import { isEnabled } from '../../lib/config';
import { ownedOrderItems } from '../../lib/customer-orders';
import { positionVariantIdOf } from '../../lib/order';
import { defineAmetrasLink } from '../../middleware/defineAmetras';

// A text or service position names no article, so it links to no variant.
export default defineAmetrasLink({
  implements: OrderItemProductVariantLink,
  // Below the default, so a commerce app installed beside this one keeps the orders unless the project picks MÖVE.
  order: -10,
  run: async ({ entityIds, context }) => {
    const { ametras } = context;
    if (!isEnabled(ametras.config, 'orders')) return { links: [] };

    const { items } = await ownedOrderItems(ametras, entityIds);
    return {
      links: items.flatMap(({ id, position }) => {
        const variantId = positionVariantIdOf(position);
        return variantId ? [{ sourceId: id, targetId: variantId }] : [];
      }),
    };
  },
});
