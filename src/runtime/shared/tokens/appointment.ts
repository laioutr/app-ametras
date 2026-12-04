import { ConflictError } from '@ebec/http';
import { z } from 'zod/v4';
import { CalendarDate } from '@laioutr-core/core-types/common';
import { defineActionToken } from '@laioutr-core/core-types/orchestr';

const OrderItemId = z.string().min(1).meta({ description: 'The order item, id `<order id>-<position number>`.' });

const DayTime = z.string().trim().min(1).meta({
  description: 'A MÖVE day-time code, such as `V`, or the day part a code of `codeMappings.dayTime` maps to, such as `morning`.',
});

/**
 * Thrown when the customer cannot book the appointment now: the goods are not ready, it is already booked, MÖVE holds
 * the delivery back, or MÖVE offers no dates for it, which is always so for a pickup.
 *
 * @public
 */
export class NotSchedulableError extends ConflictError {
  declare data: { orderItemId: string; reason: 'not-schedulable' | 'options-not-offered' };
  static readonly code = 'AMETRAS_NOT_SCHEDULABLE';

  constructor(orderItemId: string, reason: 'not-schedulable' | 'options-not-offered' = 'not-schedulable') {
    super({
      message: `Order item ${orderItemId} cannot be scheduled${reason === 'options-not-offered' ? ': MÖVE offers no dates for it' : ''}.`,
      code: NotSchedulableError.code,
      data: { orderItemId, reason },
    });
    this.name = 'NotSchedulableError';
  }
}

/**
 * Delivery dates MÖVE proposes for a delivery the customer may schedule. Every call asks MÖVE again, so the frontend
 * asks only when the customer opens scheduling; `nextFrom` continues after the last date when MÖVE may have more.
 *
 * @throws {@link NotSchedulableError} also for a pickup, which MÖVE proposes no dates for.
 * @throws OrderNotFoundError for an item of an order that is not the customer's.
 */
export const AppointmentDeliveryDatesAction = defineActionToken('ametras/appointment/delivery-dates', {
  input: z.object({
    orderItemId: OrderItemId,
    from: CalendarDate.optional().meta({ description: 'The first day to propose; today when absent or earlier.' }),
    dayTime: DayTime.optional(),
  }),
  output: z.object({
    dates: z.array(
      z.object({
        date: CalendarDate,
        dayTime: z.string().optional().meta({ description: 'The MÖVE day-time code the date was proposed for.' }),
        dayPart: z.string().optional(),
        dayTimeLabel: z.string().optional(),
      })
    ),
    nextFrom: CalendarDate.optional(),
  }),
});

/**
 * Books the delivery of the item, and so of every position that ships with it, on `date`.
 *
 * @throws {@link NotSchedulableError}
 * @throws InvalidFieldError when no day time is given and the retailer sets no default.
 * @throws OrderNotFoundError
 */
export const AppointmentBookDeliveryAction = defineActionToken('ametras/appointment/book-delivery', {
  input: z.object({ orderItemId: OrderItemId, date: CalendarDate, dayTime: DayTime.optional() }),
});

/**
 * Books the pickup of the item on `date`, at `time` if given, within the opening hours of the store it is collected at.
 *
 * @throws {@link NotSchedulableError}
 * @throws InvalidFieldError when the store is closed then.
 * @throws OrderNotFoundError
 */
export const AppointmentBookPickupAction = defineActionToken('ametras/appointment/book-pickup', {
  input: z.object({
    orderItemId: OrderItemId,
    date: CalendarDate,
    time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional()
      .meta({ description: '`HH:mm`, wall-clock time at the store.' }),
  }),
});
