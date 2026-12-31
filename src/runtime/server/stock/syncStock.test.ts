import { setTimeout } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { checkSources, stockStoresOf } from './stockStores';
import { syncStock } from './syncStock';
import { json, logger, refusal, soap } from '../../../../test/fakes';
import { createMoeveClient } from '../moeve/client';
import { createProductrClient } from '../productr/client';

const STOCK = 'fetchItemStores';
type House = [number: number, available: string | number, letter?: string];

/** What MÖVE answers for one article in one store. */
const answered = (item: number, storeKey: number, houses: House[]) =>
  `<outputFetchItemStores><itemNumber>${item}</itemNumber><itemVersion>1</itemVersion>${houses
    .map(
      ([number, available, letter = 'L']) =>
        `<outputStruct><availableStock>${available}</availableStock><numberOfStorehouseLocation>${number}</numberOfStorehouseLocation><storehouseLocationCode>${letter}</storehouseLocationCode></outputStruct>`
    )
    .join('')}<storeKey>${storeKey}</storeKey></outputFetchItemStores>`;
const skuOf = (item: number) => `${String(item).padStart(7, '0')}-01`;

interface World {
  /** The variants of each product, by the number of their article or their SKU. */
  products: (number | string)[][];
  /** Every article's storehouses, by `article@store`; an article left out is not answered for. */
  stock?: Record<string, House[]>;
  stores?: string;
  held?: Record<string, Record<string, number>>;
  /** Articles whose call MÖVE refuses. */
  refusedFor?: number[];
  /** Calls MÖVE refuses, and those it does not answer, counted from 1. */
  refusedCalls?: number[];
  lostCalls?: number[];
  /** Articles MÖVE takes too long for, whatever else is asked with them. */
  slowFor?: number[];
  /** The call from which on MÖVE answers nothing. */
  downFrom?: number;
  decimalPoint?: boolean;
  busy?: number;
  ignored?: boolean;
  refusedRow?: number;
  perPage?: number;
  /** An article for which MÖVE finds nothing at all, whatever else is asked with it. */
  notFoundWith?: number;
  /** Rows MÖVE adds to every answer. */
  added?: string;
  atOnce?: number;
  budgetMs?: number;
  fault?: boolean;
  /** An article at which MÖVE ends its answer, saying it found nothing. */
  endsAt?: number;
  /** An article for which MÖVE answers an empty list, whatever else is asked with it, and does not say why. */
  emptyWith?: number;
  delayMs?: number;
}

async function run({ products, stock = {}, stores = '501=default', held = {}, refusedFor = [], refusedCalls = [], lostCalls = [], slowFor = [], downFrom = Infinity, decimalPoint = false, busy = 0, ignored, refusedRow, perPage = 50, notFoundWith, added = '', atOnce, budgetMs, fault, endsAt, emptyWith, delayMs }: World) {
  const calls: number[] = [];
  const moeve = (async (_url: string, init: RequestInit) => {
    const body = String(init.body);
    if (body.includes('<ser:fetchSessionId>')) {
      return new Response(soap('fetchSessionId', 'fetchSessionId_out', '<outputFetchSessionId><sessionId>S</sessionId></outputFetchSessionId>'));
    }
    const pairs = [...body.matchAll(/<inputStruct><itemNumber>(\d+)<\/itemNumber><itemVersion>1<\/itemVersion><storeKey>(\d+)<\/storeKey>/g)].map(
      ([, item, store]) => [Number(item), Number(store)] as const
    );
    calls.push(pairs.length);
    if (delayMs) await setTimeout(delayMs);
    const end = pairs.findIndex(([item]) => item === endsAt);
    if (lostCalls.includes(calls.length) || calls.length >= downFrom || pairs.some(([item]) => slowFor.includes(item))) {
      if (fault) return new Response('<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><S:Fault><faultstring>kaputt</faultstring></S:Fault></S:Body></S:Envelope>', { status: 500 });
      throw new TypeError('fetch failed');
    }
    if (refusedCalls.includes(calls.length) || pairs.some(([item]) => refusedFor.includes(item))) {
      return new Response(soap(STOCK, `${STOCK}_out`, refusal(7002, 'kaputt')));
    }
    if (pairs.some(([item]) => item === emptyWith)) return new Response(soap(STOCK, `${STOCK}_out`, ''));
    if (pairs.some(([item]) => item === notFoundWith)) return new Response(soap(STOCK, `${STOCK}_out`, refusal(18, 'Keine Daten')));
    const rows = pairs.slice(0, end < 0 ? undefined : end).flatMap(([item, store]) => (stock[`${item}@${store}`] ? [answered(item, store, stock[`${item}@${store}`]!)] : []));
    return new Response(soap(STOCK, `${STOCK}_out`, (rows.join('') + added + (end < 0 ? '' : refusal(18, 'Keine Daten'))) || refusal(18, 'Keine Daten')));
  }) as typeof fetch;

  const files: string[] = [];
  let left = busy;
  const page = (name: string, records: object[], after: string | null) => {
    const start = Number(after ?? 0);
    const next = start + perPage;
    return json(200, { [name]: records.slice(start, next), next: next < records.length ? String(next) : null });
  };
  const productr = (async (url: string | URL | Request, init: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(String(url));
    const path = pathname.split('/v1/api/')[1]!;
    const after = searchParams.get('after');
    if (path === 'products') {
      return page(
        'products',
        products.map((_, at) => ({ id: `p${at}` })),
        after
      );
    }
    const [, product] = /^products\/p(\d+)\/variants$/.exec(path) ?? [];
    if (product) {
      const variants = products[Number(product)]!;
      if (variants[0] === 'deleted') return json(404, {});
      const toVariant = (one: number | string) => ({ id: `v-${one}`, sku: typeof one === 'number' ? skuOf(one) : one });
      return page('variants', variants.map(toVariant), after);
    }
    if (path === 'stock') {
      const items = searchParams.get('skus')!.split(',').map((sku) => ({
        sku,
        sources: Object.entries(held[sku] ?? {}).map(([source, quantity]) => ({ source, quantity })),
      }));
      return json(200, { items });
    }
    if (path === 'imports') {
      if ((left -= 1) >= 0) return json(400, { problems: [{ path: '', problem: 'busy' }] });
      files.push(String(init.body));
      const [header = ''] = String(init.body).split('\n');
      const columns = header.split(',').map((column) => ({ column, target: { kind: ignored && column !== 'variant_id' ? 'ignore' : 'x' } }));
      return json(201, { id: `run${files.length}`, total: String(init.body).split('\n').length - 1, file: { suggested: columns } });
    }
    if (path.endsWith('/start')) return json(200, {});
    const failures = refusedRow ? [{ row: refusedRow, problem: 'quantity' }] : [];
    return json(200, { status: 'done', changed: 1, failed: failures.length, failures });
  }) as typeof fetch;

  const log = logger();
  const clients = {
    moeve: createMoeveClient({ url: 'https://moeve.example.test', companyId: 1, userName: 'shop' }, { fetcher: moeve }),
    productr: createProductrClient('prt_x', { fetcher: productr }),
  };
  const done = await syncStock(clients, log, { stores: stockStoresOf(stores), decimalPoint, pollMs: 0, atOnce, budgetMs }).catch((error: unknown) => error as Error);
  return { done, calls, files: files.map((file) => file.split('\n')), log };
}

describe('syncStock', () => {
  it('writes what MÖVE can sell of every variant that is an article', async () => {
    const { files, done } = await run({
      products: [[1, 'SHOP-7'], ['deleted'], [2, 3]],
      stock: { '1@501': [[501, 300]], '2@501': [[501, 0]], '3@501': [[501, 1200]] },
      held: { [skuOf(2)]: { default: 4 } },
      perPage: 1,
    });
    expect(files).toEqual([['variant_id,stock:default', 'v-1,3', 'v-2,0', 'v-3,12']]);
    expect(done).toMatchObject({ articles: 3, noArticle: 1, changed: 1 });
  });

  it('leaves out what Productr holds already, and sends no file for nothing', async () => {
    const stock = { '1@501': [[501, 300]], '2@501': [[501, 500]], '3@501': [[501, 0]] } as Record<string, House[]>;
    const held: World['held'] = { [skuOf(1)]: { default: 3 }, [skuOf(2)]: { other: 5 } };
    expect((await run({ products: [[1, 2, 3]], stock, held })).files).toEqual([['variant_id,stock:default', 'v-2,5']]);
    expect((await run({ products: [[1, 3]], stock, held })).files).toEqual([]);
  });

  it('adds up the stores of one source, and only their own storehouses', async () => {
    const stock = {
      '1@501': [
        [501, 100],
        [501, 200, 'S'],
        [502, 900],
      ],
      '1@502': [
        [502, 400],
        [502, -300, 'S'],
      ],
      '1@503': [[503, 700]],
    } as Record<string, House[]>;
    const { files } = await run({ products: [[1]], stock, stores: 'L501=default, 502=default, 503=showroom' });
    expect(files).toEqual([['variant_id,stock:default,stock:showroom', 'v-1,2,7']]);
  });

  it('counts whole units only, and none below zero', async () => {
    const stock = { '1@501': [[501, 250]], '2@501': [[501, -400]] } as Record<string, House[]>;
    const { files } = await run({ products: [[1, 2]], stock, held: { [skuOf(2)]: { default: 1 } } });
    expect(files[0]!.slice(1)).toEqual(['v-1,2', 'v-2,0']);
  });

  it('takes an article MÖVE answered nothing for as sold out', async () => {
    const { files } = await run({ products: [[1, 2]], stock: { '1@501': [[501, 100]] }, held: { [skuOf(2)]: { default: 6 } } });
    expect(files[0]!.slice(1)).toEqual(['v-1,1', 'v-2,0']);
  });

  it('leaves what a store without any stock fills as it is, and says so', async () => {
    const world = { products: [[1, 2]], stock: { '1@501': [[501, 100]] } as Record<string, House[]>, held: { [skuOf(2)]: { default: 6 } } };
    const { done, files, calls } = await run({ ...world, stores: '501=default, 777=showroom' });
    expect(String(done)).toContain('in store 777');
    expect(calls).toHaveLength(1);
    expect(files).toEqual([['variant_id,stock:default,stock:showroom', 'v-1,1,', 'v-2,0,']]);
    // Of a sum the part of the other store alone would be too little.
    expect((await run({ ...world, stores: '501=default, 777=default' })).files).toEqual([]);
    const listedWithoutStock = await run({ ...world, stock: { ...world.stock, '1@777': [] }, stores: '501=default, 777=showroom' });
    expect(String(listedWithoutStock.done)).toContain('in store 777');
  });

  it('leaves a quantity it cannot read as it is', async () => {
    const stock = { '1@501': [[501, '1.00']], '2@501': [[501, 200]] } as Record<string, House[]>;
    const { files, done, log } = await run({ products: [[1, 2]], stock });
    expect(files).toEqual([['variant_id,stock:default', 'v-2,2']]);
    expect(String(done)).toContain('until a person sees to it: 1.');
    expect(log.lines[0]!.fields).toEqual({ sku: skuOf(1) });
    expect((await run({ products: [[1]], stock, decimalPoint: true })).files[0]![1]).toBe('v-1,1');
  });

  const many = Array.from({ length: 65 }, (_, at) => at + 1);
  const full = Object.fromEntries(many.map((item) => [`${item}@501`, [[501, 100]]])) as Record<string, House[]>;

  it('asks for 30 at a time, and finds the one article MÖVE refuses', async () => {
    const { calls, files, done, log } = await run({ products: [many], stock: full, refusedFor: [31] });
    expect(calls).toEqual([30, 30, 5, 6, 6, 6, 6, 6, 1, 1, 1, 1, 1, 1]);
    expect(files[0]).toHaveLength(1 + 64);
    expect(files[0]!.some((row) => row.startsWith('v-31,'))).toBe(false);
    expect(String(done)).toContain('until a person sees to it: 1.');
    expect(log.lines.map(({ fields }) => fields)).toEqual([expect.objectContaining({ article: skuOf(31), store: '501' })]);
  });

  it('does not write a sum it knows a part of only', async () => {
    const items = many.slice(0, 8);
    const stores = ['501', '502', '503', '504'];
    const stock: World['stock'] = Object.fromEntries(items.flatMap((item) => stores.map((store) => [`${item}@${store}`, [[Number(store), 100]]])));
    // The second call holds the last two stores of the eighth article alone.
    const { calls, files } = await run({ products: [items], stock, stores: stores.map((store) => `${store}=default`).join(','), lostCalls: [2, 3, 4, 5] });
    expect(calls).toEqual([30, 2, 2, 1, 1]);
    expect(files[0]).toHaveLength(1 + 7);
    expect(files[0]![1]).toBe('v-1,4');
  });

  it('asks again in the same run for what a lost answer was about', async () => {
    const items = Array.from({ length: 180 }, (_, at) => at + 1);
    const stock: World['stock'] = Object.fromEntries(items.map((item) => [`${item}@501`, [[501, 100]]]));
    const { files, done } = await run({ products: [items], stock, lostCalls: [1, 3, 5] });
    expect(files[0]).toHaveLength(1 + 180);
    expect(done).toMatchObject({ unanswered: 0, refusedByMoeve: 0 });
  });

  it('names the articles MÖVE is too slow for, and writes all others', async () => {
    const { files, done, log } = await run({ products: [many], stock: full, slowFor: [31, 37, 43, 49, 55] });
    expect(files[0]).toHaveLength(1 + 60);
    expect(String(done)).toContain('until a person sees to it: 5.');
    expect(String(done)).not.toContain('too many');
    expect(log.lines.map(({ fields }) => fields?.article)).toEqual([31, 37, 43, 49, 55].map(skuOf));
  });

  it('asks again only so often, and says what that leaves', async () => {
    const items = Array.from({ length: 720 }, (_, at) => at + 1);
    const stock: World['stock'] = Object.fromEntries(items.map((item) => [`${item}@501`, [[501, 100]]]));
    // One in every other part: more side by side would be MÖVE being down.
    const slowFor = Array.from({ length: 12 }, (_, at) => at * 60 + 1);
    const { files, done } = await run({ products: [items], stock, slowFor });
    // Ten are named, the five asked for with the last of them are left, and so are two whole parts.
    expect(files[0]).toHaveLength(1 + 720 - 10 - 5 - 2 * 30);
    expect(String(done)).toContain('until a person sees to it: 10.');
    expect(String(done)).toContain('too many articles to ask for all of them again');
  });

  it('asks again for what is lost after a refusal', async () => {
    const { files, done } = await run({ products: [many], stock: full, refusedFor: [31], lostCalls: [5] });
    expect(files[0]).toHaveLength(1 + 64);
    expect(String(done)).toContain('until a person sees to it: 1.');
  });

  it('names an article lost twice, whatever MÖVE said in between', async () => {
    // A lost part of 30, one of its sixes refused, and the second article of that lost alone.
    const { done, log } = await run({ products: [many], stock: full, refusedFor: [1], lostCalls: [1, 10] });
    expect(String(done)).toContain('until a person sees to it: 2.');
    expect(log.lines.map(({ fields }) => fields?.article)).toEqual([1, 2].map(skuOf));
  });

  it('writes what it has when MÖVE goes down while it is asked again', async () => {
    const { calls, files, done } = await run({ products: [many], stock: full, lostCalls: [2], downFrom: 4 });
    expect(calls).toHaveLength(3 + 20);
    expect(files[0]).toHaveLength(1 + 35);
    expect(String(done)).toContain('too many articles to ask for all of them again');
  });

  it('ends after three lost answers in a row and has written nothing', async () => {
    const items = Array.from({ length: 150 }, (_, at) => at + 1);
    const { done, calls, files } = await run({ products: [items], lostCalls: [1, 2, 3, 4, 5] });
    expect(done).toBeInstanceOf(Error);
    expect(calls).toHaveLength(3);
    expect(files).toEqual([]);
  });

  it('sells nothing out for a storehouse MÖVE shows no stock of', async () => {
    const world = { products: [[1, 2]], stock: { '1@501': [[501, 300]], '2@501': [[9, 300]] } as Record<string, House[]> };
    const wrongLetter = await run({ ...world, stores: 'X501=default', held: { [skuOf(1)]: { default: 3 } } });
    expect(String(wrongLetter.done)).toContain('in store X501');
    expect(wrongLetter.files).toEqual([]);
  });

  it('asks in smaller parts where a whole part was found nothing for', async () => {
    const items = Array.from({ length: 31 }, (_, at) => at + 1);
    const stock: World['stock'] = Object.fromEntries(items.map((item) => [`${item}@501`, [[501, 100]]]));
    const { files, calls } = await run({ products: [items], stock, notFoundWith: 7, held: { [skuOf(7)]: { default: 2 } } });
    expect(calls).toEqual([30, 1, 6, 6, 6, 6, 6, 1, 1, 1, 1, 1, 1]);
    expect(files[0]).toHaveLength(1 + 31);
    expect(files[0]).toContain('v-7,0');
    expect(files[0]).toContain('v-8,1');
  });

  it('looks closer at some articles only while a store shows no stock', async () => {
    const { calls, done } = await run({ products: [Array.from({ length: 900 }, (_, at) => at + 1)], stores: '777=default' });
    // 30 parts, then two of them in sixes and article by article.
    expect(calls).toHaveLength(30 + 2 * (5 + 30));
    expect(String(done)).toContain('in store 777');
  });

  it('sells out none of the articles behind the one at which MÖVE ends its answer', async () => {
    const items = many.slice(0, 10);
    const { files, done } = await run({ products: [items], stock: full, endsAt: 4, held: { [skuOf(4)]: { default: 2 } } });
    expect(files[0]!.slice(1)).toEqual(items.map((item) => (item === 4 ? 'v-4,0' : `v-${item},1`)));
    expect(done).toMatchObject({ articles: 10 });
  });

  it('finds the stock of a small shop with an article MÖVE does not know', async () => {
    const { files, done } = await run({ products: [many.slice(0, 10)], stock: full, notFoundWith: 7 });
    expect(files[0]).toHaveLength(1 + 9);
    expect(done).toMatchObject({ articles: 10 });
  });

  it('takes an empty answer without a reason for no answer on any of its articles', async () => {
    const { files } = await run({ products: [many.slice(0, 40)], stock: full, emptyWith: 7, held: { [skuOf(8)]: { default: 5 } } });
    expect(files[0]).toContain('v-8,1');
  });

  it('sells out every article MÖVE has none of once a store showed stock, however many they are', async () => {
    const items = Array.from({ length: 330 }, (_, at) => at + 1);
    const { files } = await run({ products: [items], stock: { '1@501': [[501, 100]] }, held: { [skuOf(330)]: { default: 5 } } });
    expect(files[0]!.slice(1)).toEqual(['v-1,1', 'v-330,0']);
  });

  it('comes back to the articles it did not look closer at before a store showed any stock', async () => {
    const page = (from: number) => Array.from({ length: 25 }, (_, at) => from + at);
    const stock: World['stock'] = Object.fromEntries(page(51).map((item) => [`${item}@501`, [[501, 100]]]));
    const { files } = await run({ products: [page(1), page(26), page(51)], stock, notFoundWith: 51, atOnce: 1, held: { [skuOf(75)]: { default: 5 } } });
    expect(files.flat()).toContain('v-75,1');
    expect(files.flat()).not.toContain('v-75,0');
  });

  it('looks closer at one part only where MÖVE refuses everything', async () => {
    const { calls, files, done } = await run({ products: [many], stock: full, refusedFor: many });
    expect(calls).toEqual([30, 30, 5, 6, 6, 6, 6, 6]);
    expect(files).toEqual([]);
    expect(String(done)).toContain('kaputt');
  });

  it('counts the stock of an article once, however many SKUs name it', async () => {
    const { files } = await run({ products: [[1, ` ${skuOf(1)}`]], stock: { '1@501': [[501, 300]] } });
    expect(files[0]!.slice(1)).toEqual(['v-1,3', `v- ${skuOf(1)},3`]);
  });

  it('stops asking when its time is over, and writes what it has', async () => {
    const items = Array.from({ length: 900 }, (_, at) => at + 1);
    const { calls, files, done } = await run({ products: [items], stock: { '1@501': [[501, 100]] }, delayMs: 20, budgetMs: 100 });
    expect(calls.length).toBeLessThan(12);
    expect(files[0]).toContain('v-1,1');
    expect(String(done)).toContain('more articles than a run gets through');
  });

  it('comes back to the articles read before a store showed any stock', async () => {
    const world = { products: [[1], [2]], stock: { '2@501': [[501, 100]] } as Record<string, House[]>, held: { [skuOf(1)]: { default: 6 } }, atOnce: 1 };
    expect((await run(world)).files.map(([, row]) => row)).toEqual(['v-2,1', 'v-1,0']);
  });

  it('leaves an article alone where a row may be about it', async () => {
    const { files, log } = await run({
      products: [[1, 2]],
      stock: { '1@501': [[501, 100]] },
      held: { [skuOf(2)]: { default: 6 } },
      added: '<outputFetchItemStores><itemNumber>2</itemNumber><itemVersion>1</itemVersion></outputFetchItemStores>',
    });
    expect(files[0]!.slice(1)).toEqual(['v-1,1']);
    expect(log.lines).toHaveLength(1);
  });

  it('fails where no quantity can be read, or no call is answered', async () => {
    const stock = { '1@501': [[501, 300]] } as Record<string, House[]>;
    expect(String((await run({ products: [[1]], stock, decimalPoint: true })).done)).toContain('No quantity of MÖVE can be read');
    const refused = String((await run({ products: [[1]], stock, refusedCalls: [1] })).done);
    expect(refused).toContain('kaputt');
    expect(refused).not.toContain('Stores with stock');
  });

  it('asks again in smaller parts after a fault of MÖVE', async () => {
    const items = Array.from({ length: 120 }, (_, at) => at + 1);
    const stock: World['stock'] = Object.fromEntries(items.map((item) => [`${item}@501`, [[501, 100]]]));
    const { files } = await run({ products: [items], stock, lostCalls: [1, 2, 3], fault: true });
    expect(files[0]).toHaveLength(1 + 120);
  });

  it('says so where its time does not reach', async () => {
    const { done, calls } = await run({ products: [[1]], stock: { '1@501': [[501, 100]] }, budgetMs: 0 });
    expect(String(done)).toContain('more articles than a run gets through');
    expect(calls).toEqual([]);
  });

  it('waits while Productr is busy with other files, and names a variant it refuses', async () => {
    const stock = { '1@501': [[501, 100]], '2@501': [[501, 100]] } as Record<string, House[]>;
    const { done, files, log } = await run({ products: [[1, 2]], stock, busy: 2, refusedRow: 3 });
    expect(files).toHaveLength(1);
    expect(String(done)).toContain('until a person sees to it: 1.');
    expect(log.lines[0]!.fields).toEqual({ sku: skuOf(2), reason: 'quantity' });
  });

  it('starts no import with a column Productr would pass over', async () => {
    const { done } = await run({ products: [[1]], stock: { '1@501': [[501, 100]] }, ignored: true });
    expect(String(done)).toContain('no place for the column stock:default');
  });

  it('asks MÖVE nothing where no variant is an article', async () => {
    const { calls, done } = await run({ products: [['A', 'B']] });
    expect(calls).toEqual([]);
    expect(done).toMatchObject({ noArticle: 2, articles: 0 });
  });
});

describe('the setting of the stores', () => {
  it.each(['501', '501=', 'Haus=default', 'LL501=default'])('refuses %s', (setting) => {
    expect(() => stockStoresOf(setting)).toThrow('Write it as');
  });

  it.each(['501=default, L501=default', '501=default, 0501=x', 's501=default, S501=x'])('refuses to count twice: %s', (setting) => {
    expect(() => stockStoresOf(setting)).toThrow('twice');
  });

  it('takes two storehouses of one store', () => {
    expect(stockStoresOf('L501=default, S501=default')).toHaveLength(2);
  });

  it('is empty while nothing is typed', () => {
    expect(stockStoresOf('')).toEqual([]);
  });

  it('names the sources Productr does not have', () => {
    expect(() => checkSources(stockStoresOf('501=default, 502=shop, l503=shop'), ['default'])).toThrow('the key shop,');
    expect(() => checkSources(stockStoresOf('501=default'), ['default', 'x'])).not.toThrow();
  });
});
