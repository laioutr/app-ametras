import { describe, expect, it } from 'vitest';
import { readPriceLists } from './priceLists';
import { syncPrices } from './syncPrices';
import { articleService, period, priced, productrWith, readableLog } from '../../../../test/articleWorld';
import { ProductrConflict } from '../productr/productrConflict';
import { AMETRAS_APP, settingsOf } from '../settings';

const settings = (more: object = {}) =>
  settingsOf({
    [AMETRAS_APP]: {
      moeveUrl: 'https://m.example.test',
      moeveCompanyId: '1',
      moeveUserName: 'shop',
      productrToken: 'x',
      moeveCurrency: '',
      productrPriceList: 'retail',
      productrSalePriceList: 'sale',
      productrRecommendedPriceList: 'uvp',
      ...more,
    },
  });
const HELD = [{ sku: '0000001-01' }, { sku: '0000002-01' }];
const onSale = (amount: number, more: object = {}) => ({
  variantId: 'v-0000001-01',
  price: { amount },
  minQuantity: 1,
  validFrom: null,
  validTo: null,
  originKind: 'connector',
  ...more,
});

async function run(
  entries: string[],
  productr = productrWith({ variants: HELD }),
  { now = '2027-01-15T10:00:00Z', isEverything = false, budgetMs = 60_000 } = {}
) {
  const { log, says } = readableLog();
  const lists = await readPriceLists(productr.client, settings());
  const done = await syncPrices({ articles: articleService({ entries }).service, productr: productr.client }, log, {
    lists,
    since: new Date(0),
    isEverything,
    now: new Date(now),
    pollMs: 0,
    budgetMs,
  }).catch((error: unknown) => error as Error);
  return { done, says, productr, cells: productr.store.get('0000001-01')?.cells, sales: productr.prices };
}
const set = (amount: number, validTo?: string) => ({ variantId: 'v-0000001-01', priceListId: 'l2', amount, ...(validTo && { validTo }) });

describe('what an article costs today', () => {
  it('goes to the lists of the settings, for the articles Productr holds', async () => {
    const { cells, done, sales } = await run([
      priced(1, period('2027-01-15', '', '1299.5', { uvp: '1499.00' })),
      priced(7, period('2027-01-15', '', '5.00')),
    ]);
    expect(cells).toEqual({ 'price:retail': '1299.50', 'price:uvp': '1499.00' });
    expect(done).toMatchObject({ articles: 2, changed: 1, notInProductr: 1 });
    expect(sales).toEqual([]);
  });

  it('is that of the period of today, by the clock of MÖVE', async () => {
    const entry = priced(1, period('2027-01-10', '2027-01-15', '10.00'), period('2027-01-16', '', '20.00'));
    expect((await run([entry], undefined, { now: '2027-01-15T22:59:00Z' })).cells?.['price:retail']).toBe('10.00');
    expect((await run([entry], undefined, { now: '2027-01-15T23:05:00Z' })).cells?.['price:retail']).toBe('20.00');
  });

  it('is that of the period begun last where one without an end lies below', async () => {
    const entry = priced(1, period('2027-01-01', '', '10.00'), period('2027-01-12', '2027-01-20', '10.00', { ad: '8.00' }));
    expect((await run([entry])).sales).toEqual([set(800, '2027-01-20T23:00:00.000Z')]);
  });

  it('is not written again at midnight where Productr has it', async () => {
    const held = [onSale(1000, { list: 'l1' })];
    const entries = [priced(1, period('2027-01-10', '', '10.00')), priced(2, period('2027-01-10', '', '12.00'))];
    const { productr } = await run(entries, productrWith({ variants: HELD, held }), { isEverything: true });
    expect(productr.imports.flat().map((row) => [row.external_id, row['price:retail']])).toEqual([['0000002-01', '12.00']]);
  });

  it('costs only its article where a day or an amount cannot be read', async () => {
    const good = priced(2, period('2027-01-10', '9999-12-31', '12.00', { ad: '11.00' }));
    for (const wrong of [
      period('2027-01-10', 'abc', '10.00'),
      period('2027-01-10', '2027-02-30', '10.00', { ad: '8.00' }),
      period('10.01.2027', '', '10.00'),
      period('2027-01-10', '', '19.995'),
    ]) {
      const productr = productrWith({ variants: HELD });
      const { done, sales } = await run([priced(1, wrong), good], productr);
      expect(productr.store.get('0000001-01')?.cells).toEqual({});
      expect(productr.store.get('0000002-01')?.cells['price:retail']).toBe('12.00');
      expect(sales).toEqual([{ ...set(1100), variantId: 'v-0000002-01' }]);
      expect((done as Error).message).toContain('until a person sees to it: 1');
    }
    const held = productrWith({ variants: HELD, held: [onSale(799)] });
    expect((await run([priced(1, period('2027-01-10', 'abc', '10.00'))], held)).sales).toEqual([]);
    expect((await run([priced(1, period('2027-01-10', '', '19.9900'))])).cells?.['price:retail']).toBe('19.99');
  });

  it('is not touched by a period that is over', async () => {
    const over = period('abc', '2026-12-31', '5.00');
    expect((await run([priced(1, over, period('2027-01-01', '', '10.00', { ad: '8.00' }))])).sales).toEqual([set(800)]);
    expect((await run([priced(1, over, period('2027-01-01', '', '10.00'))])).cells?.['price:retail']).toBe('10.00');
  });

  it('is named where two periods with other prices hold for the day', async () => {
    const ad = period('2027-01-01', '2027-01-31', '12.00', { ad: '8.00' });
    const { says, sales } = await run([priced(1, ad, period('2027-01-10', '', '12.00'))]);
    expect(says('several prices')).toEqual({ article: '0000001-01' });
    expect(sales).toEqual([]);
    expect(
      (await run([priced(1, period('2027-01-01', '', '9.00'), period('2027-01-10', '', '12.00'))])).says('several prices')
    ).toBeUndefined();
  });

  it('stays in Productr where MÖVE has none for today, without what ends with it', async () => {
    const productr = productrWith({ variants: HELD, held: [onSale(799), onSale(2000, { list: 'l3' })] });
    const { done, says, sales } = await run([priced(1, period('2027-02-01', '', '10.00'))], productr, { isEverything: true });
    expect(productr.imports).toEqual([]);
    expect(sales).toHaveLength(2);
    expect((done as Error).message).toContain('until a person sees to it: 1');
    expect(says('no price of an article for today')).toEqual({ article: '0000001-01' });
  });
});

describe('an advertised price', () => {
  it('ends with its period, at midnight in Germany in summer too', async () => {
    const { sales, cells } = await run([priced(1, period('2027-07-01', '2027-07-10', '10.00', { ad: '7.99' }))], undefined, {
      now: '2027-07-05T10:00:00Z',
    });
    expect(sales).toEqual([set(799, '2027-07-10T22:00:00.000Z')]);
    expect(cells).toEqual({ 'price:retail': '10.00' });
  });

  it('ends where the next period begins, and is open without either', async () => {
    const ad = period('2027-01-10', '', '10.00', { ad: '7.99' });
    expect((await run([priced(1, ad, period('2027-01-20', '', '10.00'))])).sales).toEqual([set(799, '2027-01-19T23:00:00.000Z')]);
    expect((await run([priced(1, ad)])).sales).toEqual([set(799)]);
  });

  it('is not written again, and taken off once MÖVE no longer has it', async () => {
    const held = [onSale(799)];
    const ad = priced(1, period('2027-01-10', '', '10.00', { ad: '7.99' }));
    expect((await run([ad], productrWith({ variants: HELD, held }))).sales).toEqual([]);
    const { sales } = await run([priced(1, period('2027-01-10', '', '10.00'))], productrWith({ variants: HELD, held }));
    expect(sales).toEqual([{ removed: { variantId: 'v-0000001-01', priceListId: 'l2', amount: '799' } }]);
  });

  it('a person changes over and over costs only itself', async () => {
    const productr = productrWith({ variants: HELD });
    productr.client.setPrice = () => Promise.reject(new ProductrConflict());
    const ad = period('2027-01-10', '', '10.00', { ad: '7.99' });
    const { done, says } = await run([priced(1, ad), priced(2, period('2027-01-10', '', '12.00'))], productr);
    expect(productr.store.get('0000002-01')?.cells['price:retail']).toBe('12.00');
    expect(says('refused a price')).toMatchObject({ reason: 'changed meanwhile' });
    expect((done as Error).message).toContain('until a person sees to it: 1');
  });

  it('that goes on longer gets its new end', async () => {
    const productr = productrWith({ variants: HELD, held: [onSale(799, { validTo: '2027-01-12T23:00:00.000Z' })] });
    const { sales } = await run([priced(1, period('2027-01-10', '2027-01-20', '10.00', { ad: '7.99' }))], productr);
    expect(sales).toEqual([set(799, '2027-01-20T23:00:00.000Z')]);
  });

  it('a person set stays', async () => {
    const productr = productrWith({ variants: HELD, held: [onSale(799, { originKind: 'own' })] });
    expect((await run([priced(1, period('2027-01-10', '', '10.00'))], productr)).sales).toEqual([]);
  });

  it('that cannot be read ends the one before and fails the run', async () => {
    const productr = productrWith({ variants: HELD, held: [onSale(799)] });
    const { sales, done } = await run([priced(1, period('2027-01-10', '', '10.00', { ad: '6,99' }))], productr);
    expect(sales).toHaveLength(1);
    expect((done as Error).message).toContain('not as MÖVE has them until a person sees to it: 1');
  });
});

it('takes a UVP off its list once MÖVE no longer has it, unless a person set it', async () => {
  const entry = priced(1, period('2027-01-10', '', '10.00'));
  const at = (originKind: string) => productrWith({ variants: HELD, held: [onSale(2000, { list: 'l3', originKind })] });
  expect((await run([entry], at('connector'), { isEverything: true })).sales).toEqual([
    { removed: { variantId: 'v-0000001-01', priceListId: 'l3', amount: '2000' } },
  ]);
  expect((await run([entry], at('own'), { isEverything: true })).sales).toEqual([]);
  expect((await run([entry], at('connector'))).sales).toEqual([]);
  const still = priced(1, period('2027-01-10', '', '10.00', { uvp: '20.00' }));
  expect((await run([still], at('connector'), { isEverything: true })).sales).toEqual([]);
});

describe('a run', () => {
  it('fails for a price Productr refuses, after the others', async () => {
    const refuses = (row: Record<string, string>) =>
      row['price:retail'] === '10.00' ? { problem: 'price', column: 'price:retail' } : undefined;
    const productr = productrWith({ variants: HELD, refuses });
    const { done } = await run([priced(1, period('2027-01-10', '', '10.00')), priced(2, period('2027-01-10', '', '12.00'))], productr);
    expect(productr.store.get('0000002-01')?.cells['price:retail']).toBe('12.00');
    expect((done as Error).message).toContain('see');
  });

  it('takes less than a cent for no price', async () => {
    const { productr, done } = await run([priced(1, period('2027-01-10', '', '0.001'))]);
    expect(productr.imports).toEqual([]);
    expect((done as Error).message).toContain('until a person sees to it: 1');
  });

  it('fails where MÖVE has no price at all, or more than it gets through', async () => {
    expect(((await run([], undefined, { isEverything: true })).done as Error).message).toContain('Check the setting Store');
    const { done } = await run([priced(1, period('2027-01-10', '', '10.00'))], undefined, { budgetMs: 0 });
    expect((done as Error).message).toContain('more prices than a run gets through');
  });
});

describe('the price lists of the settings', () => {
  const read = (more: object) => readPriceLists(productrWith().client, settings(more));
  it('have to be there, of the right kind and in the currency of MÖVE', async () => {
    await expect(read({ productrPriceList: 'none', productrSalePriceList: 'uvp', productrRecommendedPriceList: '' })).rejects.toThrow(
      /no price list with the key none.*uvp in the setting Sale price list is of the kind recommended/
    );
    await expect(read({ productrPriceList: 'swiss' })).rejects.toThrow('is in CHF, MÖVE trades in EUR');
  });
  it('may be some of them or none', async () => {
    await expect(read({ productrPriceList: '', productrSalePriceList: '', productrRecommendedPriceList: '' })).resolves.toEqual({});
  });
});
