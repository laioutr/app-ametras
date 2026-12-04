import { ProductVariantAvailability } from '@laioutr-core/canonical-types/entity/product-variant';
import { defaultStoreKeyOf, isEnabled } from '../../lib/config';
import { resolvePerVariant } from '../../lib/per-variant';
import { availabilityOf } from '../../lib/stock';
import { defineAmetrasComponentResolver } from '../../middleware/defineAmetras';

// `fetchItem` names no delivery type, so `availabilityDate` stays empty until master data carries one.
export default defineAmetrasComponentResolver({
  entityType: 'ProductVariant',
  label: 'Ametras MÖVE live stock',
  provides: [ProductVariantAvailability],
  // Below the default, so a commerce app installed beside this one keeps availability unless the project picks MÖVE.
  order: -10,
  cache: { ttl: '30s' },
  resolve: async ({ entityIds, context, $entity }) => {
    const { moeve, config } = context.ametras;
    if (!isEnabled(config, 'stock')) return { entities: [] };
    const storeKey = defaultStoreKeyOf(config);

    const availability = await resolvePerVariant('availability', entityIds, async ({ itemNumber, itemVersion }) => {
      const { output } = await moeve.call('fetchItem', { itemNumber, itemVersion, storeKey });
      return availabilityOf(output, config);
    });

    return { entities: [...availability].map(([id, value]) => $entity({ id, availability: value })) };
  },
});
