import { describe, expect, it } from 'vitest';
import {
  addWorkingDays,
  availabilityDateOf,
  availabilityOf,
  deliveryDateOf,
  incomingPositionOf,
  parseStockLevelId,
  reservedOf,
  stockHierarchyOf,
  stockLevelIdOf,
  stockLevelOf,
  stockLocationOf,
  storeOf,
} from './stock';
import type { StockConfig } from './stock';
import type { OutputFetchItem, OutputFetchPositionsOfStock, OutputFetchStockInformationDebitHierarchy } from '../moeve';

const config = (overrides: Partial<StockConfig> = {}): StockConfig => ({
  currency: 'EUR',
  amountsWithDecimalPoint: false,
  orderBlockCodes: ['J'],
  stores: [],
  ...overrides,
});

// MÖVE writes stock quantities with two implied decimals, so '300' is 3 pieces.
const row = (overrides: Partial<OutputFetchItem> = {}): OutputFetchItem => ({
  numberOfStorehouseLocation: 501,
  storehouseLocationCode: 'L',
  availableStock: '0',
  orderStock: '0',
  orderBlock: '',
  ...overrides,
});

const warehouse = { key: 501, name: 'Central warehouse', kind: 'warehouse', storehouseLocationCode: 'L' } as const;
const showroom = { key: 502, name: 'North showroom', kind: 'showroom', storehouseLocationCode: 'S' } as const;

describe('availabilityOf', () => {
  it('is in stock with the available quantity', () => {
    expect(availabilityOf([row({ availableStock: '300' })], config())).toEqual({ status: 'inStock', quantity: 3 });
  });

  it('is on backorder when nothing is available but stock is on order', () => {
    expect(availabilityOf([row({ availableStock: '0', orderStock: '200' })], config())).toEqual({ status: 'backorder', quantity: 0 });
  });

  it('stays orderable on backorder with nothing available or on order when no block code applies', () => {
    expect(availabilityOf([row()], config())).toEqual({ status: 'backorder', quantity: 0 });
  });

  it('is out of stock when nothing is available and an order-block code forbids ordering', () => {
    expect(availabilityOf([row({ orderStock: '200', orderBlock: 'J' })], config())).toEqual({ status: 'outOfStock', quantity: 0 });
    expect(availabilityOf([row({ orderBlock: 'J' })], config())).toEqual({ status: 'outOfStock', quantity: 0 });
  });

  it('turns 0 available into out of stock for each configured order-block code, and only for those', () => {
    const retailer = config({ orderBlockCodes: ['K', 'V'] });
    expect(availabilityOf([row({ orderBlock: 'K' })], retailer)?.status).toBe('outOfStock');
    expect(availabilityOf([row({ orderBlock: 'V' })], retailer)?.status).toBe('outOfStock');
    expect(availabilityOf([row({ orderBlock: 'J' })], retailer)?.status).toBe('backorder');
  });

  it('still sells what is in stock when ordering is blocked', () => {
    expect(availabilityOf([row({ availableStock: '100', orderBlock: 'J' })], config())).toEqual({ status: 'inStock', quantity: 1 });
  });

  it('sums the rows across storehouse locations', () => {
    const rows = [
      row({ availableStock: '300' }),
      row({ numberOfStorehouseLocation: 502, storehouseLocationCode: 'S', availableStock: '200' }),
    ];
    expect(availabilityOf(rows, config())).toEqual({ status: 'inStock', quantity: 5 });
    expect(availabilityOf(rows, config({ stores: [warehouse, showroom] }))).toEqual({ status: 'inStock', quantity: 5 });
  });

  it('subtracts safety stock per store before summing, and floors each store at 0', () => {
    const rows = [
      row({ availableStock: '100' }),
      row({ numberOfStorehouseLocation: 502, storehouseLocationCode: 'S', availableStock: '500' }),
    ];
    const stores = [
      { ...warehouse, safetyStock: 2 },
      { ...showroom, safetyStock: 1 },
    ];
    expect(availabilityOf(rows, config({ stores }))).toEqual({ status: 'inStock', quantity: 4 });
  });

  it('is on backorder when safety stock holds back everything there is', () => {
    expect(availabilityOf([row({ availableStock: '200' })], config({ stores: [{ ...warehouse, safetyStock: 2 }] }))).toEqual({
      status: 'backorder',
      quantity: 0,
    });
  });

  it('counts only rows of configured stores once stores are set', () => {
    const rows = [
      row({ availableStock: '300' }),
      row({ numberOfStorehouseLocation: 999, storehouseLocationCode: 'L', availableStock: '700' }),
    ];
    expect(availabilityOf(rows, config({ stores: [warehouse] }))).toEqual({ status: 'inStock', quantity: 3 });
  });

  it('reads whole values when MÖVE writes quantities with a decimal point', () => {
    expect(availabilityOf([row({ availableStock: '3.00' })], config({ amountsWithDecimalPoint: true }))).toEqual({
      status: 'inStock',
      quantity: 3,
    });
  });

  it('knows nothing about a variant MÖVE answers with no rows', () => {
    expect(availabilityOf([], config())).toBeUndefined();
  });

  it('refuses a quantity that is not a number instead of guessing', () => {
    expect(() => availabilityOf([row({ availableStock: 'many' })], config())).toThrow(/quantity/);
  });
});

describe('storeOf', () => {
  it('finds the store by MÖVE letter and store key, so L + 501 finds store 501', () => {
    expect(storeOf(row(), [warehouse, showroom])).toBe(warehouse);
    expect(storeOf(row({ storehouseLocationCode: 'S' }), [warehouse, showroom])).toBeUndefined();
  });

  it('matches by store key alone for a store without a letter', () => {
    const store = { key: 501, name: 'Store', kind: 'other' } as const;
    expect(storeOf(row({ storehouseLocationCode: 'S' }), [store])).toBe(store);
  });
});

describe('stockLevelOf', () => {
  it('describes the stock of one store, net of its safety stock', () => {
    const rows = [{ ...row({ availableStock: '500', orderStock: '300' }), blockedStock: '100' }];
    expect(stockLevelOf(rows, { ...warehouse, safetyStock: 1 }, config())).toEqual({
      status: 'inStock',
      onHand: 6,
      available: 4,
      incoming: 3,
    });
  });

  it('applies the same order rules as the variant', () => {
    expect(stockLevelOf([row()], warehouse, config()).status).toBe('backorder');
    expect(stockLevelOf([row({ orderStock: '100', orderBlock: 'J' })], warehouse, config()).status).toBe('outOfStock');
    expect(stockLevelOf([row({ availableStock: '100', orderBlock: 'J' })], warehouse, config()).status).toBe('inStock');
    expect(stockLevelOf([], warehouse, config())).toEqual({ status: 'backorder', onHand: 0, available: 0, incoming: 0 });
  });
});

describe('stock level and location ids', () => {
  it('round-trips a stock level id', () => {
    expect(stockLevelIdOf('1234567-01', 501)).toBe('1234567-01@501');
    expect(parseStockLevelId('1234567-01@501')).toEqual({ variantId: '1234567-01', storeKey: 501 });
  });

  it.each(['1234567-01', '1234567-01@', '@501', '1234567-01@5x1', 'abc@501', '1234567-01@-1'])('refuses %j', (id) => {
    expect(parseStockLevelId(id)).toBeUndefined();
  });

  it('describes a store as a stock location', () => {
    expect(stockLocationOf(warehouse)).toEqual({ name: 'Central warehouse', code: '501', type: 'warehouse', externalId: '501' });
    expect(stockLocationOf(showroom).type).toBe('store');
    expect(stockLocationOf({ key: 7, name: 'Other', kind: 'other' }).type).toBeUndefined();
  });
});

describe('deliveryDateOf', () => {
  it('reads an exact date', () => {
    expect(deliveryDateOf(20270115)).toBe('2027-01-15');
  });

  it('starts an ISO week on its Monday and a month third on its first day', () => {
    expect(deliveryDateOf(20270003)).toBe('2027-01-18');
    expect(deliveryDateOf(20270252)).toBe('2027-02-11');
  });

  it('knows no date for an empty or unreadable value', () => {
    expect(deliveryDateOf(0)).toBeUndefined();
    expect(deliveryDateOf(20271399)).toBeUndefined();
  });
});

const position = (overrides: Partial<OutputFetchPositionsOfStock> = {}): OutputFetchPositionsOfStock =>
  ({
    orderNumber: 880001,
    quantity: '400',
    dateOfExpectedDelivery: 20270010,
    dateOfExpectedDeliveryOnConfirmation: 20270312,
    receiptDate: '',
    ...overrides,
  }) as OutputFetchPositionsOfStock;

describe('incomingPositionOf', () => {
  it('reads the quantity, order and dates of a purchase order position', () => {
    expect(incomingPositionOf(position(), config())).toEqual({
      quantity: 4,
      orderNumber: 880001,
      expectedDelivery: '2027-03-08',
      confirmedDelivery: '2027-03-12',
    });
  });

  it('carries the receipt date once the goods arrived', () => {
    expect(incomingPositionOf(position({ receiptDate: '20270315' }), config()).receiptDate).toBe('2027-03-15');
  });
});

describe('reservedOf', () => {
  it('sums the reserved quantity of the counted storehouse locations', () => {
    const rows = [
      { numberOfStorehouseLocation: 501, storehouseLocationCode: 'L', quantity: '200' },
      { numberOfStorehouseLocation: 502, storehouseLocationCode: 'S', quantity: '100' },
      { numberOfStorehouseLocation: 999, storehouseLocationCode: 'L', quantity: '900' },
    ];
    expect(reservedOf(rows, config())).toBe(12);
    expect(reservedOf(rows, config({ stores: [warehouse, showroom] }))).toBe(3);
  });
});

describe('stockHierarchyOf', () => {
  it('reads the stock of the debit hierarchy and its order lock', () => {
    const output: OutputFetchStockInformationDebitHierarchy = {
      warehouseStock: '500',
      warehouseOrderStock: '200',
      exhibitionStock: '100',
      exhibitionOrderStock: '0',
      dropshipStock: '1000',
      funktionOrderLock: 'J',
    };
    expect(stockHierarchyOf(output, config())).toEqual({
      warehouse: 5,
      warehouseOrdered: 2,
      exhibition: 1,
      exhibitionOrdered: 0,
      dropship: 10,
      orderBlock: true,
    });
    expect(stockHierarchyOf({}, config())).toEqual({
      warehouse: 0,
      warehouseOrdered: 0,
      exhibition: 0,
      exhibitionOrdered: 0,
      dropship: 0,
      orderBlock: false,
    });
  });
});

describe('addWorkingDays', () => {
  // 2027-01-08 is a Friday.
  const friday = new Date('2027-01-08T15:30:00Z');

  it('skips the weekend', () => {
    expect(addWorkingDays(friday, 1).toISOString()).toBe('2027-01-11T00:00:00.000Z');
    expect(addWorkingDays(friday, 5).toISOString()).toBe('2027-01-15T00:00:00.000Z');
  });

  it('counts from the next working day when today is a weekend day', () => {
    const saturday = new Date('2027-01-09T09:00:00Z');
    expect(addWorkingDays(saturday, 1).toISOString()).toBe('2027-01-11T00:00:00.000Z');
    expect(addWorkingDays(saturday, 0).toISOString()).toBe('2027-01-11T00:00:00.000Z');
  });

  it('is today for no handling days on a working day', () => {
    expect(addWorkingDays(friday, 0).toISOString()).toBe('2027-01-08T00:00:00.000Z');
  });
});

describe('availabilityDateOf', () => {
  const monday = new Date('2027-01-11T08:00:00Z');

  it('adds the handling days of the delivery type in working days', () => {
    expect(availabilityDateOf('S', { S: 3 }, monday)?.toISOString()).toBe('2027-01-14T00:00:00.000Z');
    expect(availabilityDateOf('S', { S: 5 }, monday)?.toISOString()).toBe('2027-01-18T00:00:00.000Z');
  });

  it('knows no date without a delivery type or its handling days', () => {
    expect(availabilityDateOf(undefined, { S: 3 }, monday)).toBeUndefined();
    expect(availabilityDateOf('P', { S: 3 }, monday)).toBeUndefined();
    expect(availabilityDateOf('S', undefined, monday)).toBeUndefined();
    expect(availabilityDateOf('constructor', { S: 3 }, monday)).toBeUndefined();
  });
});
