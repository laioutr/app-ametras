import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deliveryStatusOf,
  dispatchKeyOf,
  isKitchenOrder,
  isListedHead,
  isListedPosition,
  newestFirst,
  orderAddressesOf,
  orderBaseOf,
  orderCostOf,
  orderDetailsOf,
  orderIdOf,
  orderItemBaseOf,
  orderItemCostOf,
  orderItemFulfillmentOf,
  orderItemIdOf,
  orderItemSchedulingOf,
  orderStateOf,
  orderStatusOf,
  outstandingOf,
  parseOrderId,
  parseOrderItemId,
  pickupStoreOf,
  positionDeliveryStatusOf,
  positionVariantIdOf,
  schedulingOf,
} from './order';
import type { OrderConfig, OrderHead, OrderPosition } from './order';
import type { AmetrasStore } from '../../shared/config';
import positionsFixture from '../moeve/fixtures/fetchTenPositionsOfSalesContract002.json';
import headsFixture from '../moeve/fixtures/fetchTenSalesContracts.json';

afterEach(() => {
  vi.restoreAllMocks();
});

const [deliveryHead, pickupHead, kitchenHead, emptyHead] = headsFixture.output as OrderHead[];
const [sofa, stool, assembly, lamp, emptyPosition] = positionsFixture.output as OrderPosition[];

const pickupStore: AmetrasStore = {
  key: 501,
  name: 'Central warehouse',
  kind: 'warehouse',
  dispatchKeys: ['H501', 'Z501'],
  address: { address1: 'Lagerstraße 1', city: 'Beispielstadt', postalCode: '12345', countryCode: 'DE' },
  openingHours: { timeZone: 'Europe/Berlin', schedule: { '1': [{ start: '10:00', end: '19:00' }] } },
};

const config = (overrides: Partial<OrderConfig> = {}): OrderConfig => ({
  currency: 'EUR',
  amountsWithDecimalPoint: false,
  outstandingSign: 'negative',
  scheduling: { scope: 'partialDelivery', kitchenStoreKeys: [], skipSupplierNumbers: [], skipAssetCodes: ['T'] },
  stores: [pickupStore],
  codeMappings: { country: { DE: 'D' }, salutation: { ms: '1', mr: '2' } },
  ...overrides,
});

const scheduling = (overrides: Partial<OrderConfig['scheduling']>) => config({ scheduling: { ...config().scheduling, ...overrides } });

const head = (overrides: Partial<OrderHead> = {}): OrderHead => ({ ...deliveryHead!, ...overrides });

// Received, not dispatched, delivered by the retailer's own vans: schedulable under the documented rule.
const position = (overrides: Partial<OrderPosition> = {}): OrderPosition => ({ ...sofa!, ...overrides });

describe('order and order item ids', () => {
  it('names an order by MÖVE contract type and number, and an item by its position', () => {
    expect(orderIdOf(deliveryHead!)).toBe('1-700101');
    expect(parseOrderId('1-700101')).toEqual({ typeOfSalesContract: 1, numberOfSalesContract: 700101 });
    expect(orderItemIdOf('1-700101', 3)).toBe('1-700101-3');
    expect(parseOrderItemId('1-700101-3')).toEqual({ orderId: '1-700101', positionNumber: 3 });
  });

  it.each(['', '700101', '1-', '-700101', '1-700101-3', '1-abc', ' 1-700101', '1-99999999999999999'])('reads "%s" as no order id', (id) => {
    expect(parseOrderId(id)).toBeUndefined();
  });

  it.each(['', '1-700101', '1-700101-', '1-700101-x', '1-700101-3-4'])('reads "%s" as no order item id', (id) => {
    expect(parseOrderItemId(id)).toBeUndefined();
  });
});

describe('listed rows', () => {
  it('skips the empty rows MÖVE fills a page of ten with', () => {
    expect(isListedHead(deliveryHead!)).toBe(true);
    expect(isListedHead(emptyHead!)).toBe(false);
    expect(isListedPosition(sofa!)).toBe(true);
    expect(isListedPosition(emptyPosition!)).toBe(false);
  });

  it('sorts the newest order first, by date and then time', () => {
    const sameDayLater = head({ numberOfSalesContract: 700104, time: 180000 });
    expect(newestFirst([pickupHead!, deliveryHead!, kitchenHead!, sameDayLater]).map(orderIdOf)).toEqual([
      '1-700103',
      '1-700104',
      '1-700101',
      '1-700102',
    ]);
  });
});

describe('deliveryStatusOf', () => {
  it.each([0, 1, 2, 3, 21, 22, 23])('is pending while the goods are not yet in, for %i', (code) => {
    expect(deliveryStatusOf(code)).toBe('pending');
  });

  // 7 is a delay, not a missed appointment, so the delivery is still in progress.
  it.each([4, 5, 6, 7])('is pending while the goods are in but not yet delivered, for %i', (code) => {
    expect(deliveryStatusOf(code)).toBe('pending');
  });

  it.each([
    [8, 'delivered'],
    [10, 'delivered'],
    [9, 'partially-shipped'],
    [20, 'cancelled'],
    [99, 'pending'],
  ])('maps %i to %s', (code, status) => {
    expect(deliveryStatusOf(code)).toBe(status);
  });
});

describe('orderStatusOf', () => {
  it.each([
    [0, 'open'],
    [1, 'open'],
    [2, 'confirmed'],
    [4, 'confirmed'],
    [9, 'confirmed'],
    [23, 'confirmed'],
    [8, 'completed'],
    [10, 'completed'],
    [20, 'cancelled'],
  ])('maps %i to %s', (code, status) => {
    expect(orderStatusOf(code)).toBe(status);
  });
});

describe('orderStateOf', () => {
  it('reads the documented statuses and shows no label without a mapping', () => {
    expect(orderStateOf(head({ statusOfSalesContract: 8 }), config())).toEqual({ status: 'completed', deliveryStatus: 'delivered' });
  });

  it('lets a configured status win over the default', () => {
    const mapped = config({ codeMappings: { orderStatus: { '8': 'shipped' } } });
    expect(orderStateOf(head({ statusOfSalesContract: 8 }), mapped).status).toBe('shipped');
    expect(orderStateOf(head({ statusOfSalesContract: 4 }), mapped).status).toBe('confirmed');
  });

  it('takes the label only from the configured labels', () => {
    const labelled = config({ codeMappings: { statusLabels: { '4': 'Goods received' } } });
    expect(orderStateOf(head({ statusOfSalesContract: 4 }), labelled).statusLabel).toBe('Goods received');
    expect(orderStateOf(head({ statusOfSalesContract: 8 }), labelled)).not.toHaveProperty('statusLabel');
  });
});

describe('positionDeliveryStatusOf', () => {
  it('reads a position status like an order status, so 7 stays pending as a delay', () => {
    expect(positionDeliveryStatusOf('7', config())).toBe('pending');
    expect(positionDeliveryStatusOf(' 8 ', config())).toBe('delivered');
  });

  it('lets a configured position status win over the default', () => {
    expect(positionDeliveryStatusOf('7', config({ codeMappings: { positionStatus: { '7': 'delayed' } } }))).toBe('delayed');
  });

  it('knows no status for an empty or unreadable code', () => {
    expect(positionDeliveryStatusOf('', config())).toBeUndefined();
    expect(positionDeliveryStatusOf('X', config())).toBeUndefined();
  });
});

describe('outstandingOf', () => {
  it('reads a negative bottom line as open by default, as a positive amount', () => {
    expect(outstandingOf('-149900', config())).toEqual({ amount: 149900, currency: 'EUR' });
    expect(outstandingOf('5000', config())).toBeUndefined();
    expect(outstandingOf('0', config())).toBeUndefined();
    expect(outstandingOf('', config())).toBeUndefined();
  });

  it('reads a positive bottom line as open when the retailer says so', () => {
    const positive = config({ outstandingSign: 'positive' });
    expect(outstandingOf('5000', positive)).toEqual({ amount: 5000, currency: 'EUR' });
    expect(outstandingOf('-5000', positive)).toBeUndefined();
  });

  it('reads amounts with a decimal point in cents', () => {
    expect(outstandingOf('-1499.00', config({ amountsWithDecimalPoint: true }))).toEqual({ amount: 149900, currency: 'EUR' });
  });
});

describe('isKitchenOrder', () => {
  it('is a kitchen order by asset code K', () => {
    expect(isKitchenOrder(kitchenHead!)).toBe(true);
    expect(isKitchenOrder(head({ assetCode: ' K ' }))).toBe(true);
    expect(isKitchenOrder(deliveryHead!)).toBe(false);
  });
});

describe('schedulingOf', () => {
  const none = { deliverySchedulable: false, pickUpSchedulable: false };

  it('lets the customer schedule a delivery for C and F', () => {
    expect(schedulingOf(position({ deliveryCode: 'C' }), head(), config())).toEqual({
      deliverySchedulable: true,
      pickUpSchedulable: false,
    });
    expect(schedulingOf(position({ deliveryCode: 'F' }), head(), config())).toEqual({
      deliverySchedulable: true,
      pickUpSchedulable: false,
    });
  });

  it('lets the customer schedule a pickup for H and Z', () => {
    expect(schedulingOf(position({ deliveryCode: 'H' }), head(), config())).toEqual({
      deliverySchedulable: false,
      pickUpSchedulable: true,
    });
    expect(schedulingOf(position({ deliveryCode: 'Z' }), head(), config())).toEqual({
      deliverySchedulable: false,
      pickUpSchedulable: true,
    });
  });

  it.each([
    ['another delivery code', { deliveryCode: 'P' }],
    ['goods not yet received', { receiptDate: 0 }],
    ['goods already dispatched', { dateOfDispatch: 20261125 }],
    ['asset code R', { assetCode: 'R' }],
    ['asset code S', { assetCode: 'S' }],
  ])('schedules nothing for %s', (_, overrides) => {
    expect(schedulingOf(position(overrides), head(), config())).toEqual(none);
  });

  it('schedules nothing while the order carries the delivery block J', () => {
    expect(schedulingOf(position(), head({ deliveryBlock: 'J' }), config())).toEqual(none);
    expect(schedulingOf(position(), head({ deliveryBlock: 'X' }), config()).deliverySchedulable).toBe(true);
  });

  it('never schedules a position of a kitchen store', () => {
    expect(schedulingOf(position({ storeKey: 503 }), head(), scheduling({ kitchenStoreKeys: [503] }))).toEqual(none);
    expect(schedulingOf(position({ storeKey: 503 }), head(), config()).deliverySchedulable).toBe(true);
  });

  it('needs every position of the same partial delivery to pass', () => {
    const waiting = position({ positionNumber: 2, receiptDate: 0 });
    expect(schedulingOf(position(), head(), config(), [position(), waiting])).toEqual(none);
    const elsewhere = position({ positionNumber: 2, receiptDate: 0, partialDeliveryCode: 2 });
    expect(schedulingOf(position(), head(), config(), [position(), elsewhere]).deliverySchedulable).toBe(true);
  });

  it('needs every position of the whole order to pass with scope order', () => {
    const elsewhere = position({ positionNumber: 2, receiptDate: 0, partialDeliveryCode: 2 });
    expect(schedulingOf(position(), head(), scheduling({ scope: 'order' }), [position(), elsewhere])).toEqual(none);
  });

  it('counts no position of a skipped supplier', () => {
    const internal = position({ positionNumber: 2, receiptDate: 0, supplier: 9999 });
    expect(schedulingOf(position(), head(), config(), [position(), internal])).toEqual(none);
    expect(schedulingOf(position(), head(), scheduling({ skipSupplierNumbers: [9999] }), [position(), internal]).deliverySchedulable).toBe(
      true
    );
  });

  it('counts no position of a skipped asset code, T by default', () => {
    const service = position({ positionNumber: 2, receiptDate: 0, assetCode: 'T' });
    expect(schedulingOf(position(), head(), config(), [position(), service]).deliverySchedulable).toBe(true);
    expect(schedulingOf(position(), head(), scheduling({ skipAssetCodes: [] }), [position(), service])).toEqual(none);
  });

  it('never schedules a skipped position itself', () => {
    expect(schedulingOf(position({ assetCode: 'T' }), head(), config())).toEqual(none);
    expect(schedulingOf(position({ supplier: 9999 }), head(), scheduling({ skipSupplierNumbers: [9999] }))).toEqual(none);
  });

  it('schedules the fixture order the way its positions stand', () => {
    const all = [sofa!, stool!, assembly!, lamp!];
    expect(schedulingOf(sofa!, deliveryHead!, config(), all)).toEqual({ deliverySchedulable: true, pickUpSchedulable: false });
    expect(schedulingOf(lamp!, deliveryHead!, config(), all)).toEqual(none);
  });
});

describe('orderBaseOf', () => {
  it('turns the head into the order number and the placement time in MÖVE time', () => {
    expect(orderBaseOf(deliveryHead!)).toEqual({ number: '700101', placedAt: '2026-11-02T14:30:00+01:00' });
    expect(orderBaseOf(pickupHead!)).toEqual({ number: '700102', placedAt: '2026-07-15T09:15:00+02:00' });
  });

  it('starts the day at midnight without a time', () => {
    expect(orderBaseOf(head({ time: 0 })).placedAt).toBe('2026-11-02T00:00:00+01:00');
  });

  it('refuses a head without a readable date', () => {
    expect(() => orderBaseOf(head({ dateOfSalesContract: 20261399 }))).toThrow(/dateOfSalesContract/);
  });
});

describe('orderCostOf', () => {
  it('reads the invoice total in cents', () => {
    expect(orderCostOf(deliveryHead!, config())).toEqual({ total: { amount: 249900, currency: 'EUR' } });
    expect(orderCostOf(head({ invoiceAmount: '2499.00' }), config({ amountsWithDecimalPoint: true }))).toEqual({
      total: { amount: 249900, currency: 'EUR' },
    });
  });

  it('knows no cost without an invoice amount', () => {
    expect(orderCostOf(head({ invoiceAmount: '' }), config())).toBeUndefined();
  });
});

describe('orderAddressesOf', () => {
  it('reads the billing and the delivery address, with country and salutation mapped back', () => {
    expect(orderAddressesOf(deliveryHead!, '1-700101', config())).toEqual({
      billing: {
        salutation: 'ms',
        firstName: 'Erika',
        lastName: 'Beispiel',
        address1: 'Beispielweg 12',
        postalCode: '12345',
        city: 'Beispielstadt',
        countryCode: 'DE',
      },
      shipping: {
        salutation: 'ms',
        firstName: 'Erika',
        lastName: 'Beispiel',
        address1: 'Lieferweg 3',
        postalCode: '12346',
        city: 'Beispieldorf',
        countryCode: 'DE',
      },
    });
  });

  it('has no delivery address when MÖVE holds none', () => {
    expect(orderAddressesOf(pickupHead!, '1-700102', config()).shipping).toBeUndefined();
  });

  it('takes an ISO country code as it is, and leaves out an address whose country it cannot read', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(orderAddressesOf(head({ countryCode: 'AT' }), '1-700101', config()).billing?.countryCode).toBe('AT');
    expect(orderAddressesOf(head({ countryCode: 'XYZ' }), '1-700101', config()).billing).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('1-700101'));
  });
});

describe('dispatch key and pickup location', () => {
  it('names the place of dispatch by delivery code and number', () => {
    expect(dispatchKeyOf(pickupHead!)).toBe('H501');
  });

  it('finds the store a pickup is collected from, with its address and opening hours', () => {
    expect(pickupStoreOf(pickupHead!, '1-700102', config())).toBe(pickupStore);
  });

  it('warns about a pickup whose dispatch key no store lists, and leaves the location out', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(pickupStoreOf(head({ deliveryCode: 'Z', placeOfDispatchNumber: 777 }), '1-700101', config())).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/1-700101.*Z777/));
  });

  it('looks for no pickup location for a delivery', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(pickupStoreOf(deliveryHead!, '1-700101', config())).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('orderDetailsOf', () => {
  it('reads deposit, open amount, delivery week and codes of the head', () => {
    expect(orderDetailsOf(deliveryHead!, '1-700101', config())).toEqual({
      deposit: { amount: 100000, currency: 'EUR' },
      depositDueDate: '2026-11-02',
      outstanding: { amount: 149900, currency: 'EUR' },
      deliveryWindow: { from: '2027-01-18', to: '2027-01-24', precision: 'week' },
      deliveryBlocked: false,
      kitchenOrder: false,
      placeOfDispatch: { code: 'L', number: 501 },
      codes: { status: 4, deliveryCode: 'C', dayTimeCode: 'V', typeOfDeliveryKey: 1 },
    });
  });

  it('reads financing and a delivery in a third of a month', () => {
    expect(orderDetailsOf(kitchenHead!, '1-700103', config())).toMatchObject({
      financing: { amount: { amount: 1290000, currency: 'EUR' }, rates: 36 },
      deliveryWindow: { from: '2027-02-11', to: '2027-02-20', precision: 'monthPart' },
      kitchenOrder: true,
      codes: { assetCode: 'K' },
    });
  });

  it('reads an exact delivery date and the pickup location', () => {
    expect(orderDetailsOf(pickupHead!, '1-700102', config())).toMatchObject({
      deliveryWindow: { from: '2026-07-20', to: '2026-07-20', precision: 'day' },
      placeOfDispatch: {
        code: 'L',
        number: 501,
        pickupLocation: { storeKey: 501, name: 'Central warehouse', address: pickupStore.address, openingHours: pickupStore.openingHours },
      },
    });
  });

  it('marks the delivery block', () => {
    expect(orderDetailsOf(head({ deliveryBlock: 'J' }), '1-700101', config())).toMatchObject({
      deliveryBlocked: true,
      codes: { deliveryBlock: 'J' },
    });
  });
});

describe('positionVariantIdOf', () => {
  it('names the variant by MÖVE article id', () => {
    expect(positionVariantIdOf(sofa!)).toBe('1000001-01');
    expect(positionVariantIdOf(position({ itemNumber: 123_456_789 }))).toBeUndefined();
  });
});

describe('orderItemBaseOf', () => {
  it('reads the shop text, quantity and article id of a position', () => {
    expect(orderItemBaseOf(sofa!, config())).toEqual({
      type: 'product',
      quantity: 1,
      title: 'Ecksofa Beispiel',
      subtitle: 'Stoff grau, Ottomane links',
      code: '1000001-01',
    });
  });

  it('falls back to the MÖVE item text', () => {
    expect(orderItemBaseOf(assembly!, config())).toMatchObject({ title: 'MONTAGE', quantity: 1 });
  });

  it('is a custom line when the item is no article', () => {
    expect(orderItemBaseOf(position({ itemNumber: 123_456_789 }), config())).toEqual({
      type: 'custom',
      quantity: 1,
      title: 'Ecksofa Beispiel',
      subtitle: 'Stoff grau, Ottomane links',
    });
  });

  it('refuses a position without a quantity', () => {
    expect(() => orderItemBaseOf(position({ quantity: '' }), config())).toThrow(/quantity/);
  });
});

describe('orderItemCostOf', () => {
  it('reads the unit price and totals it over the quantity in cents', () => {
    expect(orderItemCostOf(sofa!, '1-700101-1', config())).toEqual({
      single: { amount: 149900, currency: 'EUR' },
      total: { amount: 149900, currency: 'EUR' },
    });
    expect(orderItemCostOf(stool!, '1-700101-2', config())).toEqual({
      single: { amount: 25000, currency: 'EUR' },
      total: { amount: 50000, currency: 'EUR' },
    });
  });

  it('leaves out the cost of a discounted position rather than show a wrong total', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(orderItemCostOf(position({ positionSalesDiscount: '15000' }), '1-700101-1', config())).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('1-700101-1'));
  });
});

describe('orderItemFulfillmentOf', () => {
  it('counts the quantity as shipped once dispatched and returned once back', () => {
    expect(orderItemFulfillmentOf(sofa!, config())).toEqual({ quantityShipped: 0, quantityReturned: 0 });
    expect(orderItemFulfillmentOf(position({ dateOfDispatch: 20261125 }), config())).toEqual({ quantityShipped: 1, quantityReturned: 0 });
    expect(orderItemFulfillmentOf(position({ dateOfDispatch: 20261125, dateOfGoodsReturnedFromCustomer: 20261201 }), config())).toEqual({
      quantityShipped: 1,
      quantityReturned: 1,
    });
  });
});

describe('orderItemSchedulingOf', () => {
  const all = [sofa!, stool!, assembly!, lamp!];

  it('carries the scheduling flags, the partial delivery, status and tracking of a position', () => {
    expect(orderItemSchedulingOf(sofa!, deliveryHead!, all, config())).toEqual({
      deliverySchedulable: true,
      pickUpSchedulable: false,
      partialDelivery: 1,
      deliveryStatus: 'pending',
      tracking: [{ number: 'TRACK0000001', url: 'https://tracking.example/TRACK0000001' }],
    });
  });

  it('carries the booked delivery and pickup dates', () => {
    const booked = position({ scheduledDeliveryDate: 20270120, dateOfPickup: 20270121 });
    expect(orderItemSchedulingOf(booked, deliveryHead!, [booked], config())).toMatchObject({
      deliveryDate: '2027-01-20',
      pickUpDate: '2027-01-21',
    });
  });

  it('keeps both tracking numbers and drops a link that is not a web address', () => {
    const tracked = position({ outputStruct: [{ trackingNumber1: 'A1', trackingNumber2: 'B2', url: 'javascript:alert(1)' }] });
    expect(orderItemSchedulingOf(tracked, deliveryHead!, [tracked], config()).tracking).toEqual([{ number: 'A1' }, { number: 'B2' }]);
  });
});
