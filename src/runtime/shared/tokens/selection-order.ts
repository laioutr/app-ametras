import { z } from 'zod/v4';
import { CalendarDate, Money } from '@laioutr-core/core-types/common';
import { defineActionToken } from '@laioutr-core/core-types/orchestr';

const SelectionOrderItemSchema = z.object({
  id: z.string().meta({ description: '`<selection id>-<position number>`, which `remove-position` takes as `orderItemId`.' }),
  type: z.enum(['product', 'custom']).meta({ description: '`custom` for a line that is no article, such as assembly.' }),
  title: z.string(),
  subtitle: z.string().optional(),
  code: z.string().optional().meta({ description: 'The MÖVE article id `NNNNNNN-NN` of an article position.' }),
  quantity: z.number(),
  single: Money.optional().meta({ description: 'The unit price.' }),
  total: Money.optional().meta({ description: 'Absent for a discounted position, whose total MÖVE does not state.' }),
});

const SelectionOrderSchema = z.object({
  id: z.string().meta({ description: '`<contract type>-<contract number>`, the id format of MÖVE orders.' }),
  number: z.string(),
  placedAt: z.string().meta({ description: 'When the selection was made, an ISO 8601 date-time.' }),
  validUntil: CalendarDate.optional().meta({ description: 'The last day the offer can be confirmed.' }),
  total: Money.optional(),
  items: z
    .array(SelectionOrderItemSchema)
    .optional()
    .meta({ description: 'The positions; absent when MÖVE did not answer them, which is not the same as none.' }),
});

/**
 * The signed-in customer's selection orders, the offers MÖVE keeps as sampled sales contracts until the customer confirms
 * them. Newest first; none is a normal answer.
 *
 * @throws UnauthenticatedError for a guest.
 */
export const SelectionOrderGetAllAction = defineActionToken('ametras/selection-order/get-all', {
  output: z.object({ selectionOrders: z.array(SelectionOrderSchema) }),
});

/**
 * Confirms one of the customer's selection orders in MÖVE. Once MÖVE no longer lists the selection, a repeat call answers
 * OrderNotFoundError; while it still does, MÖVE is asked again and decides.
 *
 * @throws OrderNotFoundError for an id that is not one of the customer's selection orders.
 * @throws UnauthenticatedError for a guest.
 */
export const SelectionOrderConfirmAction = defineActionToken('ametras/selection-order/confirm', {
  input: z.object({ orderId: z.string().trim().min(1).max(40) }),
  output: z.object({ orderId: z.string(), confirmed: z.literal(true) }),
});

/**
 * Removes a position from one of the customer's selection orders and answers the selection as MÖVE lists it afterwards,
 * without `selectionOrder` once MÖVE no longer lists it. A repeat call for the same position answers OrderNotFoundError.
 *
 * @throws OrderNotFoundError for an id that names no position of the customer's selection orders.
 * @throws UnauthenticatedError for a guest.
 */
export const SelectionOrderRemovePositionAction = defineActionToken('ametras/selection-order/remove-position', {
  input: z.object({ orderItemId: z.string().trim().min(1).max(50) }),
  output: z.object({ selectionOrder: SelectionOrderSchema.optional() }),
});

export type SelectionOrder = z.infer<typeof SelectionOrderSchema>;
export type SelectionOrderItem = z.infer<typeof SelectionOrderItemSchema>;
