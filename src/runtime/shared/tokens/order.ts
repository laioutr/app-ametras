import { z } from 'zod/v4';
import { LocationAddress } from '@laioutr-core/canonical-types';
import { DeliveryStatus } from '@laioutr-core/canonical-types/entity/order';
import { CalendarDate, Money, OpeningHours } from '@laioutr-core/core-types/common';
import { defineEntityComponentToken } from '@laioutr-core/core-types/orchestr';

const DeliveryWindowSchema = z
  .object({
    from: CalendarDate,
    to: CalendarDate,
    precision: z.enum(['day', 'week', 'monthPart']).meta({
      description: 'How exactly MÖVE promises the date: a day, an ISO week, or the beginning, middle or end of a month.',
    }),
  })
  .meta({ description: 'When the order is expected, as the first and last day MÖVE allows for.' });

const PickupLocationSchema = z.object({
  storeKey: z.number().int(),
  name: z.string(),
  address: LocationAddress.optional(),
  openingHours: OpeningHours.optional(),
});

const OrderDetailsSchema = z.object({
  deposit: Money.optional().meta({ description: 'The deposit agreed with the customer.' }),
  depositDueDate: CalendarDate.optional(),
  outstanding: Money.optional().meta({ description: 'What the customer still owes, always positive; absent when nothing is open.' }),
  financing: z
    .object({ amount: Money.optional(), rates: z.number().int().optional().meta({ description: 'Number of instalments.' }) })
    .optional(),
  deliveryWindow: DeliveryWindowSchema.optional(),
  deliveryBlocked: z.boolean().meta({ description: 'MÖVE holds the delivery back, so no appointment can be booked.' }),
  kitchenOrder: z
    .boolean()
    .meta({ description: 'A kitchen order, planned with the customer in the store rather than position by position.' }),
  placeOfDispatch: z
    .object({
      code: z.string().optional(),
      number: z.number().int(),
      pickupLocation: PickupLocationSchema.optional().meta({
        description: 'Where a pickup is collected, from the store that lists its dispatch key.',
      }),
    })
    .optional(),
  codes: z
    .object({
      status: z.number().int(),
      deliveryCode: z.string().optional(),
      assetCode: z.string().optional(),
      dayTimeCode: z.string().optional(),
      deliveryBlock: z.string().optional(),
      salesContractBlock: z.string().optional(),
      typeOfDeliveryKey: z.number().int().optional(),
    })
    .meta({ description: "MÖVE's own codes of the order, for a retailer's frontend that reads more than the canonical status." }),
});

/** What MÖVE knows of an order beyond the canonical components: money still to settle, delivery timing and its codes. */
export const OrderAmetrasDetails = defineEntityComponentToken('ametrasDetails', {
  entityType: 'Order',
  schema: OrderDetailsSchema,
});

const OrderItemSchedulingSchema = z.object({
  deliverySchedulable: z.boolean().meta({ description: 'The customer may book a delivery appointment for this position now.' }),
  pickUpSchedulable: z.boolean().meta({ description: 'The customer may book a pickup appointment for this position now.' }),
  deliveryDate: CalendarDate.optional().meta({ description: 'The delivery appointment already booked.' }),
  pickUpDate: CalendarDate.optional().meta({ description: 'The pickup appointment already booked.' }),
  partialDelivery: z
    .number()
    .int()
    .meta({ description: 'The partial delivery MÖVE ships the position with; its positions are scheduled together.' }),
  deliveryStatus: DeliveryStatus.optional(),
  tracking: z.array(z.object({ number: z.string(), url: z.string().optional() })).optional(),
});

/** Whether and when a position of a MÖVE order can be delivered or picked up. */
export const OrderItemAmetrasScheduling = defineEntityComponentToken('ametrasScheduling', {
  entityType: 'OrderItem',
  schema: OrderItemSchedulingSchema,
});

export type OrderDetails = z.infer<typeof OrderDetailsSchema>;
export type OrderItemScheduling = z.infer<typeof OrderItemSchedulingSchema>;
