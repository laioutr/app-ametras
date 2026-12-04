import { afterEach, describe, expect, it, vi } from 'vitest';
import { ametrasConfig } from './config';
import { moeveClientOf } from './moeve-client';
import { resolveStockLevels } from './stock-levels';
import type { MoeveClient, MoeveClientInput, MoeveResult } from '../moeve';

const config = ametrasConfig({
  dialogName: 'Laioutr',
  currency: 'EUR',
  amountsWithDecimalPoint: false,
  transport: 'fixtures',
  timeoutMs: 8000,
  defaultStoreKey: 501,
  stores: [
    { key: 501, name: 'Central warehouse', kind: 'warehouse', storehouseLocationCode: 'L', safetyStock: 1 },
    { key: 502, name: 'North showroom', kind: 'showroom', storehouseLocationCode: 'S' },
  ],
});

const variantIds = (count: number) => Array.from({ length: count }, (_, index) => `${String(1_000_001 + index).padStart(7, '0')}-01`);

const levelIds = (variants: string[], storeKeys = [501, 502]) => variants.flatMap((variant) => storeKeys.map((key) => `${variant}@${key}`));

type StoresInput = MoeveClientInput<'fetchItemStores'>;

/** MÖVE echoes every requested (article, store) pair with the store's own row; article 1000001 has 2 pieces, each next one 1 more. */
const echoStores = (input: StoresInput): MoeveResult<'fetchItemStores'> => ({
  output: (input.inputStruct ?? []).map(({ itemNumber, itemVersion, storeKey }) => ({
    itemNumber,
    itemVersion,
    storeKey,
    outputStruct: [
      {
        numberOfStorehouseLocation: storeKey,
        storehouseLocationCode: storeKey === 501 ? 'L' : 'S',
        availableStock: String(200 + (itemNumber - 1_000_001) * 100),
        orderStock: '0',
        orderBlock: '',
      },
    ],
  })),
});

const spyOnStores = (moeve: MoeveClient, answer: (input: StoresInput) => Promise<MoeveResult<'fetchItemStores'>>) =>
  vi.spyOn(moeve, 'call').mockImplementation((async (op: string, input: unknown) => {
    expect(op).toBe('fetchItemStores');
    return answer(input as StoresInput);
  }) as MoeveClient['call']);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolveStockLevels', () => {
  it('asks MÖVE for 10 variants at 2 stores in one call', async () => {
    const moeve = moeveClientOf(config);
    const call = vi.spyOn(moeve, 'call');

    await resolveStockLevels(moeve, levelIds(variantIds(10)), config);

    expect(call).toHaveBeenCalledTimes(1);
    expect((call.mock.calls[0]![1] as StoresInput).inputStruct).toHaveLength(20);
  });

  it('splits 31 pairs into calls of at most 30', async () => {
    const moeve = moeveClientOf(config);
    const call = spyOnStores(moeve, async (input) => echoStores(input));
    const ids = levelIds(variantIds(31), [501]);

    const { entities } = await resolveStockLevels(moeve, ids, config);

    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls.map(([, input]) => (input as StoresInput).inputStruct?.length)).toEqual([30, 1]);
    expect(entities.map((entity) => entity.id).sort()).toEqual([...ids].sort());
  });

  it('matches each answer back to its variant and store', async () => {
    const moeve = moeveClientOf(config);
    spyOnStores(moeve, async (input) => {
      const result = echoStores(input);
      return { output: [...result.output].reverse() };
    });

    const { entities } = await resolveStockLevels(moeve, levelIds(['1000001-01', '1000003-01']), config);
    const byId = new Map(entities.map((entity) => [entity.id, entity.base]));

    // 2 pieces less a safety stock of 1 at store 501, and 4 pieces at store 502 for article 1000003.
    expect(byId.get('1000001-01@501')).toMatchObject({ available: 1, onHand: 2 });
    expect(byId.get('1000001-01@502')).toMatchObject({ available: 2, onHand: 2 });
    expect(byId.get('1000003-01@502')).toMatchObject({ available: 4, onHand: 4 });
  });

  it('gives a pair MÖVE does not answer an empty stock level', async () => {
    const moeve = moeveClientOf(config);
    spyOnStores(moeve, async () => ({ output: [] }));

    const { entities } = await resolveStockLevels(moeve, ['1000001-01@501'], config);

    expect(entities).toEqual([{ id: '1000001-01@501', base: { status: 'backorder', onHand: 0, available: 0, incoming: 0 } }]);
  });

  it('leaves out only the stock levels of a failing call, naming them in a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const moeve = moeveClientOf(config);
    spyOnStores(moeve, async (input) => {
      if (input.inputStruct?.some((pair) => pair.itemNumber === 1_000_031))
        throw new Error('MÖVE could not be reached for fetchItemStores');
      return echoStores(input);
    });
    const ids = levelIds(variantIds(31), [501]);

    const { entities } = await resolveStockLevels(moeve, ids, config);

    expect(entities).toHaveLength(30);
    expect(entities.some((entity) => entity.id === '1000031-01@501')).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('"1000031-01@501"');
    expect(warn.mock.calls[0]![0]).toContain('MÖVE could not be reached for fetchItemStores');
  });

  it('runs at most five calls at a time', async () => {
    const moeve = moeveClientOf(config);
    let inFlight = 0;
    let peak = 0;
    const call = spyOnStores(moeve, async (input) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight--;
      return echoStores(input);
    });

    await resolveStockLevels(moeve, levelIds(variantIds(200), [501]), config);

    expect(call).toHaveBeenCalledTimes(7);
    expect(peak).toBe(5);
  });

  it('reports a stock level of a store no longer configured as not found, and skips an unreadable id with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const moeve = moeveClientOf(config);
    const call = spyOnStores(moeve, async (input) => echoStores(input));

    const { entities, notFound } = await resolveStockLevels(moeve, ['1000001-01@999', 'garbage', '1000001-01@501'], config);

    expect(notFound).toEqual(['1000001-01@999']);
    expect(entities.map((entity) => entity.id)).toEqual(['1000001-01@501']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"garbage"'));
    expect(call).toHaveBeenCalledTimes(1);
  });
});
