import { afterEach, describe, expect, it, vi } from 'vitest';
import { ametrasConfig } from './config';
import { moeveClientOf } from './moeve-client';
import {
  confirmationInputOf,
  confirmSelectionOrder,
  deletionInputOf,
  removeSelectionOrderPosition,
  selectionOrderOf,
  selectionOrders,
} from './selection-order';
import { OrderNotFoundError, UnauthenticatedError } from '@laioutr-core/canonical-types/ecommerce';
import type { AmetrasContext } from './customer-orders';
import type { OutputFetchTenPositionsOfSalesContract002List, OutputFetchTenSampledSalesContracts002 } from '../moeve';
import { AmetrasError } from '../moeve';
import { moeveFixtures } from '../moeve/fixtures/index';

const CUSTOMER = 4711;

const configOf = (extra: Record<string, unknown> = {}) =>
  ametrasConfig({
    dialogName: 'Laioutr',
    defaultStoreKey: 10,
    currency: 'EUR',
    amountsWithDecimalPoint: false,
    transport: 'fixtures',
    timeoutMs: 8000,
    ...extra,
  });

const context = (config = configOf(), customerNumber: () => Promise<number> = async () => CUSTOMER): AmetrasContext => ({
  moeve: moeveClientOf(config),
  config,
  customerNumber,
});

const heads = moeveFixtures.fetchTenSampledSalesContracts002!.output as OutputFetchTenSampledSalesContracts002[];
const positions = moeveFixtures.fetchTenPositionsOfSalesContract002!.output as OutputFetchTenPositionsOfSalesContract002List[];
const [older, newer] = heads as [OutputFetchTenSampledSalesContracts002, OutputFetchTenSampledSalesContracts002];
const [sofa, stool] = positions as [OutputFetchTenPositionsOfSalesContract002List, OutputFetchTenPositionsOfSalesContract002List];

const SOFA_ITEM = {
  id: '2-800202-1',
  type: 'product',
  title: 'Ecksofa Beispiel',
  subtitle: 'Stoff grau, Ottomane links',
  code: '1000001-01',
  quantity: 1,
  single: { amount: 149900, currency: 'EUR' },
  total: { amount: 149900, currency: 'EUR' },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('selectionOrderOf', () => {
  it('maps the head and its positions, with money in cents and the offer deadline as a date', () => {
    expect(selectionOrderOf(newer, [sofa, stool], configOf())).toEqual({
      id: '2-800202',
      number: '800202',
      placedAt: '2026-12-01T09:30:00+01:00',
      validUntil: '2027-01-15',
      total: { amount: 39900, currency: 'EUR' },
      items: [SOFA_ITEM, expect.objectContaining({ id: '2-800202-2', quantity: 2, total: { amount: 50000, currency: 'EUR' } })],
    });
  });

  it('leaves out the items when MÖVE did not answer them, and a deadline of 0', () => {
    const order = selectionOrderOf({ ...newer, sampledOfferUntil: 0 }, undefined, configOf());
    expect(order).not.toHaveProperty('items');
    expect(order).not.toHaveProperty('validUntil');
  });

  it('leaves out an unreadable position with a warning naming its item id', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const order = selectionOrderOf(newer, [sofa, { ...stool, quantity: '' }], configOf());
    expect(order.items).toEqual([SOFA_ITEM]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('2-800202-2'));
  });

  it('refuses a head without a date', () => {
    expect(() => selectionOrderOf({ ...newer, dateOfSalesContract: 99_999_999 }, [], configOf())).toThrow(/dateOfSalesContract/);
  });
});

describe('selectionOrders', () => {
  it("lists the customer's selection orders, newest first, every page of them, each with its positions", async () => {
    const ametras = context();
    const all = vi.spyOn(ametras.moeve, 'all');
    const orders = await selectionOrders(ametras);
    expect(all).toHaveBeenCalledWith('fetchTenSampledSalesContracts002', { numberOfCustomer: CUSTOMER });
    expect(all).toHaveBeenCalledWith('fetchTenPositionsOfSalesContract002', {
      numberOfCustomer: CUSTOMER,
      typeOfSalesContract: 2,
      numberOfSalesContract: 800201,
    });
    expect(orders.map((order) => order.id)).toEqual(['2-800202', '2-800201']);
    expect(orders[0]?.items?.[0]).toEqual(SOFA_ITEM);
  });

  it('skips an unreadable row with a warning naming its id', async () => {
    const ametras = context();
    vi.spyOn(ametras.moeve, 'all').mockImplementation(async (op) =>
      op === 'fetchTenSampledSalesContracts002' ? [older, { ...newer, invoiceAmount: '12,50' }] : []
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await selectionOrders(ametras)).map((order) => order.id)).toEqual(['2-800201']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('2-800202'));
  });

  it('lists a selection order without items, with a warning, when its positions cannot be read', async () => {
    const ametras = context();
    vi.spyOn(ametras.moeve, 'all').mockImplementation(async (op) => {
      if (op === 'fetchTenSampledSalesContracts002') return [newer];
      throw new AmetrasError(op, 4711, [{ code: 4711, message: 'refused' }]);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const [order] = await selectionOrders(ametras);
    expect(order).toMatchObject({ id: '2-800202' });
    expect(order).not.toHaveProperty('items');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('2-800202'));
  });

  it('answers a guest as unauthenticated without calling MÖVE', async () => {
    const ametras = context(configOf(), () => Promise.reject(new UnauthenticatedError()));
    const all = vi.spyOn(ametras.moeve, 'all');
    await expect(selectionOrders(ametras)).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(all).not.toHaveBeenCalled();
  });
});

describe('confirmationInputOf', () => {
  it("confirms at the selection's own store, or the default store when it names none", () => {
    expect(confirmationInputOf(newer, configOf())).toEqual({ typeOfSalesContract: 2, numberOfSalesContract: 800202, storeKey: 501 });
    expect(confirmationInputOf({ ...newer, storeKey: 0 }, configOf())).toMatchObject({ storeKey: 10 });
  });
});

describe('confirmSelectionOrder', () => {
  it("confirms one of the customer's selection orders", async () => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');
    await expect(confirmSelectionOrder(ametras, '2-800202')).resolves.toEqual({ orderId: '2-800202', confirmed: true });
    expect(call).toHaveBeenCalledWith('confirmationOfSampledSalesContract', {
      typeOfSalesContract: 2,
      numberOfSalesContract: 800202,
      storeKey: 501,
    });
  });

  it.each([
    ['of another customer', '2-900001'],
    ['of a placed order', '1-700101'],
    ['that is malformed', '2-800202; DROP'],
  ])('answers an id %s as not found, before any write', async (_case, id) => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');
    await expect(confirmSelectionOrder(ametras, id)).rejects.toBeInstanceOf(OrderNotFoundError);
    expect(call).not.toHaveBeenCalledWith('confirmationOfSampledSalesContract', expect.anything());
  });

  it('throws when MÖVE answers Success N', async () => {
    const ametras = context();
    vi.spyOn(ametras.moeve, 'call').mockResolvedValue({ output: [{ success: 'N' }] } as never);
    await expect(confirmSelectionOrder(ametras, '2-800202')).rejects.toBeInstanceOf(AmetrasError);
  });
});

describe('deletionInputOf', () => {
  it('names the position by its article and its unique position number', () => {
    expect(deletionInputOf(newer, stool)).toEqual({
      typeOfSalesContract: 2,
      numberOfSalesContract: 800202,
      itemNumber: 1000002,
      itemVersion: 1,
      uniquePositionNumberOfSalesContract: 2,
    });
  });
});

describe('removeSelectionOrderPosition', () => {
  it('deletes the position and answers the selection order as MÖVE lists it afterwards', async () => {
    const ametras = context();
    let deleted = false;
    vi.spyOn(ametras.moeve, 'all').mockImplementation(async (op) => {
      if (op === 'fetchTenSampledSalesContracts002') return deleted ? [{ ...newer, invoiceAmount: '25000' }] : [newer];
      return deleted ? [sofa] : [sofa, stool];
    });
    const call = vi.spyOn(ametras.moeve, 'call').mockImplementation(async () => {
      deleted = true;
      return { output: [{ requestSolved: 1 }] } as never;
    });

    const { selectionOrder } = await removeSelectionOrderPosition(ametras, '2-800202-2');
    expect(call).toHaveBeenCalledWith('deletePositionOfSampledSalesContract', deletionInputOf(newer, stool));
    expect(selectionOrder).toMatchObject({ id: '2-800202', total: { amount: 25000, currency: 'EUR' }, items: [SOFA_ITEM] });
  });

  it('answers without a selection order once MÖVE no longer lists it, as after its last position', async () => {
    const ametras = context();
    let deleted = false;
    vi.spyOn(ametras.moeve, 'all').mockImplementation(async (op) => {
      if (op === 'fetchTenSampledSalesContracts002') return deleted ? [] : [newer];
      return [stool];
    });
    vi.spyOn(ametras.moeve, 'call').mockImplementation(async () => {
      deleted = true;
      return { output: [{ requestSolved: 1 }] } as never;
    });
    await expect(removeSelectionOrderPosition(ametras, '2-800202-2')).resolves.toEqual({});
  });

  it('warns when MÖVE still lists the position after deleting it', async () => {
    const ametras = context();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { selectionOrder } = await removeSelectionOrderPosition(ametras, '2-800202-2');
    expect(selectionOrder?.items?.map((item) => item.id)).toContain('2-800202-2');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('2-800202-2'));
  });

  it.each([
    ['of another customer', '2-900001-1'],
    ['that names no position of the selection', '2-800202-99'],
    ['that is malformed', '2-800202'],
  ])('answers an item id %s as not found, before any write', async (_case, id) => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');
    await expect(removeSelectionOrderPosition(ametras, id)).rejects.toBeInstanceOf(OrderNotFoundError);
    expect(call).not.toHaveBeenCalledWith('deletePositionOfSampledSalesContract', expect.anything());
  });
});
