import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bookDelivery, bookPickup, collectDeliveryDates, dayTimeCodeFor, dayTimeOf, deliveryDates, pickupClosedAt } from './appointment';
import { ametrasConfig } from './config';
import { moeveClientOf } from './moeve-client';
import { InvalidFieldError, OrderNotFoundError, UnauthenticatedError } from '@laioutr-core/canonical-types/ecommerce';
import type { AmetrasContext } from './customer-orders';
import type { OrderPosition } from './order';
import { NotSchedulableError } from '../../shared/tokens/appointment';
import positionsFixture from '../moeve/fixtures/fetchTenPositionsOfSalesContract002.json';

const CUSTOMER = 4711;

const configOf = (extra: Record<string, unknown> = {}) =>
  ametrasConfig({
    defaultStoreKey: 10,
    dialogName: 'Laioutr',
    currency: 'EUR',
    amountsWithDecimalPoint: false,
    transport: 'fixtures',
    timeoutMs: 8000,
    ...extra,
  });

const DAY_TIMES = { V: { dayPart: 'morning', label: 'Morning' }, N: { dayPart: 'afternoon', label: 'Afternoon' } };

const context = (
  config = configOf({ codeMappings: { dayTime: DAY_TIMES } }),
  customerNumber: () => Promise<number> = async () => CUSTOMER
): AmetrasContext => ({ moeve: moeveClientOf(config), config, customerNumber });

/** The fixture positions with `patch` applied to the position of `positionNumber`. */
const positionsWith = (positionNumber: number, patch: Partial<OrderPosition>) =>
  (positionsFixture.output as OrderPosition[]).map((position) =>
    position.positionNumber === positionNumber ? { ...position, ...patch } : position
  );

const servePositions = (ametras: AmetrasContext, positions: OrderPosition[]) => {
  const all = ametras.moeve.all.bind(ametras.moeve);
  return vi
    .spyOn(ametras.moeve, 'all')
    .mockImplementation((async (op: string, input: never) =>
      op === 'fetchTenPositionsOfSalesContract002' ? positions : all(op as never, input)) as never);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T09:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('dayTimeOf', () => {
  it('names the day part and label of a mapped code', () => {
    expect(dayTimeOf('V', configOf({ codeMappings: { dayTime: DAY_TIMES } }))).toEqual({
      dayTime: 'V',
      dayPart: 'morning',
      dayTimeLabel: 'Morning',
    });
  });

  it('passes an unmapped code through, with a warning naming it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(dayTimeOf('G', configOf({ codeMappings: { dayTime: DAY_TIMES } }))).toEqual({ dayTime: 'G' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"G"'));
  });

  it('answers nothing without a code', () => {
    expect(dayTimeOf(undefined, configOf())).toEqual({});
  });
});

describe('dayTimeCodeFor', () => {
  const config = configOf({ codeMappings: { dayTime: DAY_TIMES }, appointments: { defaultDayTimeCode: 'G' } });

  it('takes a mapped code as it is and a day part as the code mapped to it', () => {
    expect(dayTimeCodeFor('N', config)).toBe('N');
    expect(dayTimeCodeFor('morning', config)).toBe('V');
  });

  it('passes an unknown value through as a code, with a warning naming it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(dayTimeCodeFor('X', config)).toBe('X');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"X"'));
  });

  it('falls back to the default code, and to none without one', () => {
    expect(dayTimeCodeFor(undefined, config)).toBe('G');
    expect(dayTimeCodeFor(undefined, configOf())).toBeUndefined();
  });
});

describe('collectDeliveryDates', () => {
  const fiveFrom = (startingDate: number) => {
    const first = new Date(`${String(startingDate).slice(0, 4)}-${String(startingDate).slice(4, 6)}-${String(startingDate).slice(6)}`);
    const day = (offset: number) => Number(new Date(first.getTime() + offset * 86_400_000).toISOString().slice(0, 10).replaceAll('-', ''));
    return { dateProposal1: day(0), dateProposal2: day(1), dateProposal3: day(2), dateProposal4: day(5), dateProposal5: day(6) };
  };

  it('stops at the cap and continues the day after the last proposal', async () => {
    const request = vi.fn(async (startingDate: number) => fiveFrom(startingDate));

    const result = await collectDeliveryDates(request, '2026-12-07', 2);

    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.map(([startingDate]) => startingDate)).toEqual([20261207, 20261214]);
    expect(result.dates).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-19',
      '2026-12-20',
    ]);
    expect(result.nextFrom).toBe('2026-12-21');
  });

  it('stops before the cap once MÖVE proposes fewer than five dates, and then has no next page', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({ dateProposal1: 20261207, dateProposal2: 20261208, dateProposal3: 0, dateProposal4: 0, dateProposal5: 0 });

    const result = await collectDeliveryDates(request, '2026-12-07', 6);

    expect(request).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ dates: ['2026-12-07', '2026-12-08'] });
  });

  it('drops proposals before the starting day, repeated or unreadable', async () => {
    const request = vi.fn().mockResolvedValueOnce({
      dateProposal1: 20261201,
      dateProposal2: 20261208,
      dateProposal3: 20261208,
      dateProposal4: 20261399,
      dateProposal5: 0,
    });

    expect(await collectDeliveryDates(request, '2026-12-07', 6)).toEqual({ dates: ['2026-12-08'] });
  });

  it('answers no dates when MÖVE answers none', async () => {
    const request = vi.fn().mockResolvedValueOnce(undefined);
    expect(await collectDeliveryDates(request, '2026-12-07', 6)).toEqual({ dates: [] });
  });
});

describe('pickupClosedAt', () => {
  const hours = {
    timeZone: 'Europe/Berlin',
    schedule: { 1: [{ start: '10:00', end: '19:00' }], 6: [{ start: '10:00', end: '16:00' }] },
    exceptions: { '2026-12-21': [], '2026-12-27': [{ start: '12:00', end: '16:00' }] },
  };

  it('answers nothing while the store is open', () => {
    expect(pickupClosedAt(hours, '2026-12-14')).toBeUndefined();
    expect(pickupClosedAt(hours, '2026-12-14', '10:00')).toBeUndefined();
    expect(pickupClosedAt(hours, '2026-12-27', '12:30')).toBeUndefined();
  });

  it('names the date on a closed day, the schedule or an exception closing it', () => {
    expect(pickupClosedAt(hours, '2026-12-13')).toBe('date');
    expect(pickupClosedAt(hours, '2026-12-21', '11:00')).toBe('date');
  });

  it('names the time outside the opening windows, the closing minute included', () => {
    expect(pickupClosedAt(hours, '2026-12-14', '09:59')).toBe('time');
    expect(pickupClosedAt(hours, '2026-12-14', '19:00')).toBe('time');
  });
});

describe('deliveryDates', () => {
  it('asks MÖVE for dates of the delivery from today, mapping the day time', async () => {
    const ametras = context(configOf({ codeMappings: { dayTime: DAY_TIMES }, appointments: { maxDateRequests: 1 } }));
    const call = vi.spyOn(ametras.moeve, 'call');

    const result = await deliveryDates(ametras, { orderItemId: '1-700101-1', dayTime: 'morning' });

    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith('createDateRequest', {
      startingDate: 20261203,
      dayTimeCode: 'V',
      termination: {
        numberOfCustomer: CUSTOMER,
        typeOfSalesContract: 1,
        numberOfSalesContract: 700101,
        partialDeliveryCode: 1,
        deliveryCode: 'C',
      },
    });
    expect(result.dates[0]).toEqual({ date: '2026-12-08', dayTime: 'V', dayPart: 'morning', dayTimeLabel: 'Morning' });
    expect(result.dates).toHaveLength(5);
    expect(result.nextFrom).toBe('2026-12-15');
  });

  it('starts at a later day the customer asks for, never before today', async () => {
    const ametras = context(configOf({ appointments: { maxDateRequests: 1 } }));
    const call = vi.spyOn(ametras.moeve, 'call');

    await deliveryDates(ametras, { orderItemId: '1-700101-1', from: '2026-12-20' });
    await deliveryDates(ametras, { orderItemId: '1-700101-1', from: '2026-11-01' });

    expect(call.mock.calls.map(([, input]) => (input as { startingDate: number }).startingDate)).toEqual([20261220, 20261203]);
  });

  it('offers no dates for a pickup, without asking MÖVE for any', async () => {
    const ametras = context();
    servePositions(ametras, positionsWith(4, { receiptDate: 20261201 }));
    const call = vi.spyOn(ametras.moeve, 'call');

    const error = await deliveryDates(ametras, { orderItemId: '1-700102-4' }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(NotSchedulableError);
    expect((error as NotSchedulableError).data).toEqual({ orderItemId: '1-700102-4', reason: 'options-not-offered' });
    expect(call).not.toHaveBeenCalled();
  });

  it('offers no dates for a delivery that cannot be scheduled yet', async () => {
    const ametras = context();
    servePositions(ametras, positionsWith(2, { receiptDate: 0 }));
    const call = vi.spyOn(ametras.moeve, 'call');

    await expect(deliveryDates(ametras, { orderItemId: '1-700101-1' })).rejects.toBeInstanceOf(NotSchedulableError);
    expect(call).not.toHaveBeenCalled();
  });
});

describe('bookDelivery', () => {
  it('books the delivery of the item with the day-time code', async () => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');

    await bookDelivery(ametras, { orderItemId: '1-700101-1', date: '2026-12-10', dayTime: 'afternoon' });

    expect(call).toHaveBeenCalledWith('createTermination', {
      deliveryDate: 20261210,
      dayTimeCode: 'N',
      termination: {
        numberOfCustomer: CUSTOMER,
        typeOfSalesContract: 1,
        numberOfSalesContract: 700101,
        partialDeliveryCode: 1,
        deliveryCode: 'C',
      },
    });
  });

  it('sends the default day-time code when the customer names none', async () => {
    const ametras = context(configOf({ appointments: { defaultDayTimeCode: 'G' } }));
    const call = vi.spyOn(ametras.moeve, 'call');

    await bookDelivery(ametras, { orderItemId: '1-700101-1', date: '2026-12-10' });

    expect(call).toHaveBeenCalledWith('createTermination', expect.objectContaining({ dayTimeCode: 'G' }));
  });

  it('refuses a booking without a day time and without a default, before asking MÖVE anything', async () => {
    const ametras = context(configOf());
    const call = vi.spyOn(ametras.moeve, 'call');
    const all = vi.spyOn(ametras.moeve, 'all');

    const error = await bookDelivery(ametras, { orderItemId: '1-700101-1', date: '2026-12-10' }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(InvalidFieldError);
    expect((error as InvalidFieldError).data).toEqual({ reason: 'MISSING', field: ['dayTime'] });
    expect(call).not.toHaveBeenCalled();
    expect(all).not.toHaveBeenCalled();
  });

  it('refuses an item the scheduling rule holds back, before booking anything', async () => {
    const ametras = context();
    servePositions(ametras, positionsWith(2, { receiptDate: 0 }));
    const call = vi.spyOn(ametras.moeve, 'call');

    await expect(bookDelivery(ametras, { orderItemId: '1-700101-1', date: '2026-12-10', dayTime: 'V' })).rejects.toBeInstanceOf(
      NotSchedulableError
    );
    expect(call).not.toHaveBeenCalled();
  });

  it('refuses a pickup item, which is booked as a pickup', async () => {
    const ametras = context();
    servePositions(ametras, positionsWith(4, { receiptDate: 20261201 }));
    const call = vi.spyOn(ametras.moeve, 'call');

    await expect(bookDelivery(ametras, { orderItemId: '1-700102-4', date: '2026-12-10', dayTime: 'V' })).rejects.toBeInstanceOf(
      NotSchedulableError
    );
    expect(call).not.toHaveBeenCalled();
  });

  it.each([
    ['an order of someone else', '1-123456-1'],
    ['a malformed id', '1-700101'],
    ['a position the order lacks', '1-700101-9'],
  ])('answers %s as not found, booking nothing', async (_, orderItemId) => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');

    await expect(bookDelivery(ametras, { orderItemId, date: '2026-12-10', dayTime: 'V' })).rejects.toBeInstanceOf(OrderNotFoundError);
    expect(call).not.toHaveBeenCalled();
  });

  it('answers a guest as unauthenticated', async () => {
    const ametras = context(undefined, () => Promise.reject(new UnauthenticatedError()));
    await expect(bookDelivery(ametras, { orderItemId: '1-700101-1', date: '2026-12-10', dayTime: 'V' })).rejects.toBeInstanceOf(
      UnauthenticatedError
    );
  });
});

describe('bookPickup', () => {
  const pickupStore = (openingHours?: object) => ({
    key: 501,
    name: 'Central warehouse',
    kind: 'warehouse',
    dispatchKeys: ['H501'],
    ...(openingHours ? { openingHours } : {}),
  });
  const hours = { timeZone: 'Europe/Berlin', schedule: { 1: [{ start: '10:00', end: '19:00' }] } };

  const ready = (config = configOf({ stores: [pickupStore(hours)] })) => {
    const ametras = context(config);
    servePositions(ametras, positionsWith(4, { receiptDate: 20261201 }));
    return ametras;
  };

  it('books the pickup on the day and at the time the store is open', async () => {
    const ametras = ready();
    const call = vi.spyOn(ametras.moeve, 'call');

    await bookPickup(ametras, { orderItemId: '1-700102-4', date: '2026-12-14', time: '14:30' });

    expect(call).toHaveBeenCalledWith('createPickUpTermination', {
      deliveryDate: 20261214,
      timeOfPickUp: 143000,
      termination: {
        numberOfCustomer: CUSTOMER,
        typeOfSalesContract: 1,
        numberOfSalesContract: 700102,
        partialDeliveryCode: 2,
        deliveryCode: 'H',
      },
    });
  });

  it('refuses a day or a time the store is closed, booking nothing', async () => {
    const ametras = ready();
    const call = vi.spyOn(ametras.moeve, 'call');

    const sunday = await bookPickup(ametras, { orderItemId: '1-700102-4', date: '2026-12-13' }).catch((caught: unknown) => caught);
    const early = await bookPickup(ametras, { orderItemId: '1-700102-4', date: '2026-12-14', time: '08:00' }).catch(
      (caught: unknown) => caught
    );

    expect((sunday as InvalidFieldError).data).toEqual({ reason: 'INVALID_VALUE', field: ['date'] });
    expect((early as InvalidFieldError).data).toEqual({ reason: 'INVALID_VALUE', field: ['time'] });
    expect(call).not.toHaveBeenCalled();
  });

  it('books any day when the store lists no opening hours', async () => {
    const ametras = ready(configOf({ stores: [pickupStore()] }));
    const call = vi.spyOn(ametras.moeve, 'call');

    await bookPickup(ametras, { orderItemId: '1-700102-4', date: '2026-12-13' });

    expect(call).toHaveBeenCalledWith('createPickUpTermination', expect.objectContaining({ deliveryDate: 20261213, timeOfPickUp: 0 }));
  });

  it('refuses a pickup whose goods are not in yet, before booking anything', async () => {
    const ametras = context(configOf({ stores: [pickupStore(hours)] }));
    const call = vi.spyOn(ametras.moeve, 'call');

    await expect(bookPickup(ametras, { orderItemId: '1-700102-4', date: '2026-12-14' })).rejects.toBeInstanceOf(NotSchedulableError);
    expect(call).not.toHaveBeenCalled();
  });
});
