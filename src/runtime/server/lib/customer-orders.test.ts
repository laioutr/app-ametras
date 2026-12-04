import { afterEach, describe, expect, it, vi } from 'vitest';
import { ametrasConfig } from './config';
import { orderPositions, ownedOrder, ownedOrderItems, ownedOrders } from './customer-orders';
import { moeveClientOf } from './moeve-client';
import { OrderNotFoundError, UnauthenticatedError } from '@laioutr-core/canonical-types/ecommerce';
import type { AmetrasContext } from './customer-orders';

afterEach(() => {
  vi.restoreAllMocks();
});

const config = ametrasConfig({
  defaultStoreKey: 10,
  dialogName: 'Laioutr',
  currency: 'EUR',
  amountsWithDecimalPoint: false,
  transport: 'fixtures',
  timeoutMs: 8000,
});

const CUSTOMER = 4711;

const context = (customerNumber: () => Promise<number> = async () => CUSTOMER): AmetrasContext => ({
  moeve: moeveClientOf(config),
  config,
  customerNumber,
});

describe('ownedOrders', () => {
  it("lists the signed-in customer's orders by id, without MÖVE's empty rows", async () => {
    const ametras = context();
    const all = vi.spyOn(ametras.moeve, 'all');

    const orders = await ownedOrders(ametras);

    expect([...orders.keys()]).toEqual(['1-700101', '1-700102', '1-700103']);
    expect(all).toHaveBeenCalledWith('fetchTenSalesContracts', { numberOfCustomer: CUSTOMER });
  });

  it('asks MÖVE once per request however many handlers need the list', async () => {
    const ametras = context();
    const all = vi.spyOn(ametras.moeve, 'all');

    await Promise.all([ownedOrders(ametras), ownedOrders(ametras), ownedOrder(ametras, '1-700101')]);

    expect(all).toHaveBeenCalledTimes(1);
    await ownedOrders(context());
    expect(all).toHaveBeenCalledTimes(1);
  });

  it('answers a guest as unauthenticated without asking MÖVE', async () => {
    const ametras = context(() => Promise.reject(new UnauthenticatedError()));
    const all = vi.spyOn(ametras.moeve, 'all');

    await expect(ownedOrders(ametras)).rejects.toBeInstanceOf(UnauthenticatedError);
    await expect(ownedOrder(ametras, '1-700101')).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(all).not.toHaveBeenCalled();
  });

  it('leaves out a row whose contract cannot name an order, with a warning', async () => {
    const ametras = context();
    vi.spyOn(ametras.moeve, 'all').mockResolvedValue([
      { dateOfSalesContract: 20261102, typeOfSalesContract: 1, numberOfSalesContract: 700101 },
      { dateOfSalesContract: 20261102, typeOfSalesContract: 1, numberOfSalesContract: -5 },
    ] as never);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect([...(await ownedOrders(ametras)).keys()]).toEqual(['1-700101']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('-5'));
  });
});

describe('ownedOrder', () => {
  it("answers the head of one of the customer's orders", async () => {
    await expect(ownedOrder(context(), '1-700102')).resolves.toMatchObject({ numberOfSalesContract: 700102, deliveryCode: 'H' });
  });

  it.each([
    ['an order of someone else', '1-123456'],
    ['a malformed id', '1-700101; drop'],
    ['an order item id', '1-700101-1'],
  ])('answers %s as not found', async (_, id) => {
    const error = await ownedOrder(context(), id).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OrderNotFoundError);
  });
});

describe('orderPositions', () => {
  it("reads an owned order's positions for the customer, without MÖVE's empty rows", async () => {
    const ametras = context();
    const all = vi.spyOn(ametras.moeve, 'all');

    const positions = await orderPositions(ametras, '1-700101');

    expect(positions.map((position) => position.positionNumber)).toEqual([1, 2, 3, 4]);
    expect(all).toHaveBeenCalledWith('fetchTenPositionsOfSalesContract002', {
      numberOfCustomer: CUSTOMER,
      typeOfSalesContract: 1,
      numberOfSalesContract: 700101,
    });
  });

  it('reads the positions of an order once per request', async () => {
    const ametras = context();
    const all = vi.spyOn(ametras.moeve, 'all');

    await Promise.all([orderPositions(ametras, '1-700101'), orderPositions(ametras, '1-700101')]);

    expect(all.mock.calls.filter(([op]) => op === 'fetchTenPositionsOfSalesContract002')).toHaveLength(1);
  });

  it('reads no positions of a kitchen order, which is planned in the store', async () => {
    const ametras = context();
    const all = vi.spyOn(ametras.moeve, 'all');

    await expect(orderPositions(ametras, '1-700103')).resolves.toEqual([]);
    expect(all.mock.calls.filter(([op]) => op === 'fetchTenPositionsOfSalesContract002')).toHaveLength(0);
  });

  it('reads no positions of an order the customer does not own', async () => {
    const ametras = context();
    const all = vi.spyOn(ametras.moeve, 'all');

    await expect(orderPositions(ametras, '1-123456')).rejects.toBeInstanceOf(OrderNotFoundError);
    expect(all.mock.calls.filter(([op]) => op === 'fetchTenPositionsOfSalesContract002')).toHaveLength(0);
  });

  it('keeps the first of two positions with the same number, with a warning', async () => {
    const ametras = context();
    const listed = { itemNumber: 1000001, itemVersion: 1, partialDeliveryCode: 1 };
    vi.spyOn(ametras.moeve, 'all').mockImplementation(async (op) =>
      op === 'fetchTenSalesContracts' ?
        [{ dateOfSalesContract: 20261102, typeOfSalesContract: 1, numberOfSalesContract: 700101 }]
      : [
          { ...listed, positionNumber: 1, quantity: '100' },
          { ...listed, positionNumber: 1, quantity: '200' },
        ]
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(await orderPositions(ametras, '1-700101')).toEqual([{ ...listed, positionNumber: 1, quantity: '100' }]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('1-700101-1'));
  });
});

describe('ownedOrderItems', () => {
  it('finds each item with its position, its order head and the positions it ships with', async () => {
    const { items, notFound } = await ownedOrderItems(context(), ['1-700101-1', '1-700101-4', '1-700101-9']);

    expect(items.map((item) => [item.id, item.orderId, item.position.positionNumber])).toEqual([
      ['1-700101-1', '1-700101', 1],
      ['1-700101-4', '1-700101', 4],
    ]);
    expect(items[0]!.head.numberOfSalesContract).toBe(700101);
    expect(items[0]!.positions).toHaveLength(4);
    expect(notFound).toEqual(['1-700101-9']);
  });

  it.each([
    ['an item of an order of someone else', '1-123456-1'],
    ['a malformed item id', '1-700101'],
  ])('answers %s as not found', async (_, id) => {
    const error = await ownedOrderItems(context(), ['1-700101-1', id]).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OrderNotFoundError);
  });

  it('answers a guest as unauthenticated, even for a malformed id', async () => {
    const ametras = context(() => Promise.reject(new UnauthenticatedError()));
    await expect(ownedOrderItems(ametras, ['nonsense'])).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it('leaves out the items of an order whose positions MÖVE fails to answer, with a warning', async () => {
    const ametras = context();
    const all = ametras.moeve.all.bind(ametras.moeve);
    vi.spyOn(ametras.moeve, 'all').mockImplementation(async (op, input) => {
      if (op === 'fetchTenPositionsOfSalesContract002' && (input as { numberOfSalesContract: number }).numberOfSalesContract === 700102) {
        throw new Error('MÖVE timed out');
      }
      return all(op, input as never);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { items, notFound } = await ownedOrderItems(ametras, ['1-700101-1', '1-700102-1']);

    expect(items.map((item) => item.id)).toEqual(['1-700101-1']);
    expect(notFound).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/1-700102.*MÖVE timed out/));
  });
});
