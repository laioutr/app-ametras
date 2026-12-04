import type { IncomingStockPosition, StockHierarchy } from '../../../shared/tokens/stock';
import type { ResolverEntity } from '@laioutr-core/orchestr/types';
import {
  ProductVariantAmetrasIncomingStock,
  ProductVariantAmetrasReservations,
  ProductVariantAmetrasStockHierarchy,
} from '../../../shared/tokens/stock';
import { defaultStoreKeyOf, isEnabled } from '../../lib/config';
import { resolvePerVariant } from '../../lib/per-variant';
import { incomingPositionOf, reservedOf, stockHierarchyOf } from '../../lib/stock';
import { defineAmetrasComponentResolver } from '../../middleware/defineAmetras';

type Provided =
  typeof ProductVariantAmetrasIncomingStock | typeof ProductVariantAmetrasReservations | typeof ProductVariantAmetrasStockHierarchy;

interface StockDetails {
  ametrasIncomingStock?: { positions: IncomingStockPosition[] };
  ametrasReservations?: { reserved: number };
  ametrasStockHierarchy?: StockHierarchy;
}

export default defineAmetrasComponentResolver({
  entityType: 'ProductVariant',
  label: 'Ametras MÖVE stock details',
  provides: [ProductVariantAmetrasIncomingStock, ProductVariantAmetrasReservations, ProductVariantAmetrasStockHierarchy],
  cache: {
    ttl: '60s',
    // Purchase orders change with the supplier's confirmations, not with every sale.
    components: { ametrasIncomingStock: { ttl: '10m' } },
  },
  resolve: async ({ entityIds, requestedComponents, context }) => {
    const { moeve, config } = context.ametras;
    if (!isEnabled(config, 'stock')) return { entities: [] };
    const wants = new Set(requestedComponents);
    const storeKey = wants.has('ametrasReservations') || wants.has('ametrasStockHierarchy') ? defaultStoreKeyOf(config) : undefined;

    // One after the other, so the resolver keeps to as many MÖVE calls in flight as it has variants in flight.
    const details = await resolvePerVariant('stock details', entityIds, async ({ itemNumber, itemVersion }) => {
      const found: StockDetails = {};
      if (wants.has('ametrasIncomingStock')) {
        const positions = await moeve.all('fetchPositionsOfStock', { itemNumber, itemVersion });
        found.ametrasIncomingStock = { positions: positions.map((row) => incomingPositionOf(row, config)) };
      }
      if (storeKey !== undefined && wants.has('ametrasReservations')) {
        const { output } = await moeve.call('fetchItemReservation', { itemNumber, itemVersion, storeKey });
        found.ametrasReservations = { reserved: reservedOf(output, config) };
      }
      if (storeKey !== undefined && wants.has('ametrasStockHierarchy')) {
        const { output } = await moeve.call('fetchStockInformationDebitHierarchy', { itemNumber, itemVersion, store: storeKey });
        if (output[0]) found.ametrasStockHierarchy = stockHierarchyOf(output[0], config);
      }
      return found;
    });

    // Only the requested components are read; Orchestr takes no others from this resolver.
    return { entities: [...details].map(([id, found]) => ({ id, ...found }) as ResolverEntity<Provided>) };
  },
});
