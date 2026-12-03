import { orderPositions, ownedOrder } from './customer-orders';
import { appointmentKindOf, parseOrderItemId, pickupStoreOf, schedulingOf } from './order';
import { InvalidFieldError, OrderNotFoundError } from '@laioutr-core/canonical-types/ecommerce';
import type { AmetrasConfig } from './config';
import type { AmetrasContext } from './customer-orders';
import type { OrderHead, OrderPosition } from './order';
import type {
  AppointmentBookDeliveryAction,
  AppointmentBookPickupAction,
  AppointmentDeliveryDatesAction,
} from '../../shared/tokens/appointment';
import type { OutputCreateDateRequest, Termination } from '../moeve';
import type { OpeningHours, Weekday } from '@laioutr-core/core-types/common';
import type { ActionTokenInputOf, ActionTokenOutputOf } from '@laioutr-core/core-types/orchestr';
import { NotSchedulableError } from '../../shared/tokens/appointment';
import { dateFromMoeve, dateToMoeve, moeveDateAt } from '../moeve';

type DayTimeConfig = Pick<AmetrasConfig, 'codeMappings' | 'appointments'>;

const warn = (message: string) => console.warn(`[ametras] appointments: ${message}`);

/** The day part and label of a MÖVE day-time code; an unmapped code is passed on alone. */
export const dayTimeOf = (
  code: string | undefined,
  config: Pick<AmetrasConfig, 'codeMappings'>
): { dayTime?: string; dayPart?: string; dayTimeLabel?: string } => {
  if (code === undefined) return {};
  const dayTimes = config.codeMappings?.dayTime ?? {};
  if (!Object.hasOwn(dayTimes, code)) {
    warn(`the day-time code "${code}" is not in codeMappings.dayTime; its dates carry no day part.`);
    return { dayTime: code };
  }
  const { dayPart, label } = dayTimes[code]!;
  return { dayTime: code, dayPart, dayTimeLabel: label };
};

/**
 * The MÖVE day-time code for what the customer chose: a mapped code, or the code a day part is mapped from. Anything
 * else goes to MÖVE as a code, which refuses it if it knows no such code. Without a choice, the retailer's default.
 */
export const dayTimeCodeFor = (requested: string | undefined, config: DayTimeConfig): string | undefined => {
  if (requested === undefined) return config.appointments.defaultDayTimeCode;
  const dayTimes = config.codeMappings?.dayTime ?? {};
  if (Object.hasOwn(dayTimes, requested)) return requested;
  const fromDayPart = Object.entries(dayTimes).find(([, { dayPart }]) => dayPart === requested)?.[0];
  if (fromDayPart !== undefined) return fromDayPart;
  warn(`"${requested}" is neither a code nor a day part of codeMappings.dayTime; it is sent to MÖVE as a code.`);
  return requested;
};

const PROPOSALS_PER_REQUEST = 5;

const DAY_MS = 86_400_000;

const dayAfter = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/**
 * Pages through MÖVE's date proposals from `from`, each request starting the day after the last date it got, for at most
 * `maxRequests` requests. A request with fewer than five usable dates means MÖVE has no more; stopping at the cap
 * instead leaves `nextFrom`, where the next page would start.
 */
export const collectDeliveryDates = async (
  request: (startingDate: number) => Promise<OutputCreateDateRequest | undefined>,
  from: string,
  maxRequests: number
): Promise<{ dates: string[]; nextFrom?: string }> => {
  const dates: string[] = [];
  let cursor = from;
  for (let count = 0; count < maxRequests; count++) {
    const answer = await request(dateToMoeve(cursor));
    const proposals =
      answer ? [answer.dateProposal1, answer.dateProposal2, answer.dateProposal3, answer.dateProposal4, answer.dateProposal5] : [];
    const usable = [
      ...new Set(proposals.map((raw) => dateFromMoeve(raw)).filter((date): date is string => date !== undefined && date >= cursor)),
    ].sort();
    dates.push(...usable);
    if (usable.length < PROPOSALS_PER_REQUEST) return { dates };
    cursor = dayAfter(usable.at(-1)!);
  }
  return { dates, nextFrom: cursor };
};

const isoWeekdayOf = (iso: string): Weekday => (((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1) as Weekday;

/**
 * What keeps a pickup on `date`, at `time` if given, from the store's opening hours: the day, when the store is closed
 * all day, or the time, when it falls outside every window. An exception for the date replaces the weekly schedule.
 */
export const pickupClosedAt = (hours: OpeningHours, date: string, time?: string): 'date' | 'time' | undefined => {
  const windows = hours.exceptions && Object.hasOwn(hours.exceptions, date) ? hours.exceptions[date] : hours.schedule[isoWeekdayOf(date)];
  if (!windows?.length) return 'date';
  if (time === undefined) return undefined;
  // Zero-padded HH:mm compares correctly as text; the store closes at `end`, so that minute is outside.
  return windows.some((window) => window.start <= time && time < window.end) ? undefined : 'time';
};

interface OwnedItem {
  orderId: string;
  head: OrderHead;
  position: OrderPosition;
  positions: OrderPosition[];
}

/** One of the customer's order items; MÖVE failures pass on, since an item a booking cannot see must not read as missing. */
const ownedItem = async (ametras: AmetrasContext, orderItemId: string): Promise<OwnedItem> => {
  const parsed = parseOrderItemId(orderItemId);
  if (!parsed) throw new OrderNotFoundError(orderItemId);
  const head = await ownedOrder(ametras, parsed.orderId);
  const positions = await orderPositions(ametras, parsed.orderId);
  const position = positions.find((each) => each.positionNumber === parsed.positionNumber);
  if (!position) throw new OrderNotFoundError(parsed.orderId);
  return { orderId: parsed.orderId, head, position, positions };
};

const schedulableItem = async (ametras: AmetrasContext, orderItemId: string, kind: 'delivery' | 'pickup'): Promise<OwnedItem> => {
  const item = await ownedItem(ametras, orderItemId);
  const scheduling = schedulingOf(item.position, item.head, ametras.config, item.positions);
  if (!(kind === 'delivery' ? scheduling.deliverySchedulable : scheduling.pickUpSchedulable)) throw new NotSchedulableError(orderItemId);
  return item;
};

/** The customer number comes from the session, never from the input, so no booking reaches another customer's order. */
const terminationOf = async (ametras: AmetrasContext, { head, position }: OwnedItem): Promise<Termination> => {
  const deliveryCode = position.deliveryCode?.trim();
  return {
    numberOfCustomer: await ametras.customerNumber(),
    typeOfSalesContract: head.typeOfSalesContract,
    numberOfSalesContract: head.numberOfSalesContract,
    partialDeliveryCode: position.partialDeliveryCode,
    ...(deliveryCode ? { deliveryCode } : {}),
  };
};

const todayInMoeve = () => moeveDateAt(new Date());

const bookingDateOf = (date: string): number => {
  if (date < todayInMoeve()) throw new InvalidFieldError('INVALID_VALUE', ['date']);
  return dateToMoeve(date);
};

export const deliveryDates = async (
  ametras: AmetrasContext,
  input: ActionTokenInputOf<typeof AppointmentDeliveryDatesAction>
): Promise<ActionTokenOutputOf<typeof AppointmentDeliveryDatesAction>> => {
  const { config } = ametras;
  const dayTimeCode = dayTimeCodeFor(input.dayTime, config);
  const item = await ownedItem(ametras, input.orderItemId);
  if (appointmentKindOf(item.position) === 'pickup') throw new NotSchedulableError(input.orderItemId, 'options-not-offered');
  const scheduling = schedulingOf(item.position, item.head, config, item.positions);
  if (!scheduling.deliverySchedulable) throw new NotSchedulableError(input.orderItemId);

  const termination = await terminationOf(ametras, item);
  const today = todayInMoeve();
  const { dates, nextFrom } = await collectDeliveryDates(
    async (startingDate) =>
      (
        await ametras.moeve.call('createDateRequest', {
          startingDate,
          termination,
          ...(dayTimeCode === undefined ? {} : { dayTimeCode }),
        })
      ).output[0],
    input.from && input.from > today ? input.from : today,
    config.appointments.maxDateRequests
  );
  const dayTime = dayTimeOf(dayTimeCode, config);
  return { dates: dates.map((date) => ({ date, ...dayTime })), ...(nextFrom === undefined ? {} : { nextFrom }) };
};

export const bookDelivery = async (ametras: AmetrasContext, input: ActionTokenInputOf<typeof AppointmentBookDeliveryAction>) => {
  const dayTimeCode = dayTimeCodeFor(input.dayTime, ametras.config);
  if (dayTimeCode === undefined) throw new InvalidFieldError('MISSING', ['dayTime']);
  const deliveryDate = bookingDateOf(input.date);
  const item = await schedulableItem(ametras, input.orderItemId, 'delivery');
  await ametras.moeve.call('createTermination', { deliveryDate, dayTimeCode, termination: await terminationOf(ametras, item) });
};

export const bookPickup = async (ametras: AmetrasContext, input: ActionTokenInputOf<typeof AppointmentBookPickupAction>) => {
  const deliveryDate = bookingDateOf(input.date);
  const item = await schedulableItem(ametras, input.orderItemId, 'pickup');
  const hours = pickupStoreOf(item.head, item.orderId, ametras.config)?.openingHours;
  const closed = hours && pickupClosedAt(hours, input.date, input.time);
  if (closed) throw new InvalidFieldError('INVALID_VALUE', [closed]);
  await ametras.moeve.call('createPickUpTermination', {
    deliveryDate,
    // MÖVE takes the time as HHMMSS and 0 for none.
    timeOfPickUp: input.time ? Number(`${input.time.replace(':', '')}00`) : 0,
    termination: await terminationOf(ametras, item),
  });
};
