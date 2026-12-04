import { z } from 'zod/v4';
import { CalendarDate } from '@laioutr-core/core-types/common';
import { defineEntityComponentToken, defineLinkToken } from '@laioutr-core/core-types/orchestr';

/** One stock level per configured store, id `<variant id>@<store key>`. */
export const ProductVariantStockLevelsLink = defineLinkToken('ametras/product-variant/stock-levels', {
  label: 'Stock levels from MÖVE',
  description: "The variant's live stock at each of the retailer's stores.",
  source: 'ProductVariant',
  target: 'StockLevel',
  type: 'multi',
});

export const StockLevelStockLocationLink = defineLinkToken('ametras/stock-level/stock-location', {
  label: 'Stock location of a MÖVE stock level',
  description: 'The store a stock level counts, id `<store key>`.',
  source: 'StockLevel',
  target: 'StockLocation',
  type: 'single',
});

const IncomingStockPositionSchema = z.object({
  quantity: z.number(),
  orderNumber: z.number().int().meta({ description: "The retailer's purchase order number in MÖVE." }),
  expectedDelivery: CalendarDate.optional().meta({
    description: 'When the supplier is expected to deliver. MÖVE may only name a week or a third of a month; then this is its first day.',
  }),
  confirmedDelivery: CalendarDate.optional().meta({
    description: 'The delivery date the supplier confirmed, read like `expectedDelivery`.',
  }),
  receiptDate: CalendarDate.optional().meta({ description: 'When the goods arrived, once they have.' }),
});

/** Open and received purchase order positions of the variant. */
export const ProductVariantAmetrasIncomingStock = defineEntityComponentToken('ametrasIncomingStock', {
  entityType: 'ProductVariant',
  schema: z.object({ positions: z.array(IncomingStockPositionSchema) }),
});

/** Units reserved for customers across the counted stores. */
export const ProductVariantAmetrasReservations = defineEntityComponentToken('ametrasReservations', {
  entityType: 'ProductVariant',
  schema: z.object({ reserved: z.number() }),
});

const StockHierarchySchema = z.object({
  warehouse: z.number(),
  warehouseOrdered: z.number(),
  exhibition: z.number().meta({ description: 'Units on display in showrooms.' }),
  exhibitionOrdered: z.number(),
  dropship: z.number().meta({ description: 'Units the supplier ships straight to the customer.' }),
  orderBlock: z.boolean().meta({ description: 'MÖVE forbids ordering the article from the supplier.' }),
});

/** Stock as MÖVE's debit hierarchy sees it from the default store. */
export const ProductVariantAmetrasStockHierarchy = defineEntityComponentToken('ametrasStockHierarchy', {
  entityType: 'ProductVariant',
  schema: StockHierarchySchema,
});

export type IncomingStockPosition = z.infer<typeof IncomingStockPositionSchema>;
export type StockHierarchy = z.infer<typeof StockHierarchySchema>;
