import { json, logger } from './fakes';
import { type ArticleService, createArticleService } from '../src/runtime/server/articles/articleService';
import { createProductrClient } from '../src/runtime/server/productr/client';

export type Row = Record<string, string>;

/** A file of an import read back by its header. */
export function rowsIn(csv: string): Row[] {
  const lines: string[][] = [[]];
  for (const [, quoted, plain, end] of csv.matchAll(/(?:"((?:[^"]|"")*)"|([^,\n]*))(,|\n|$)/g)) {
    lines.at(-1)!.push(quoted?.replaceAll('""', '"') ?? plain ?? '');
    if (end === '\n') lines.push([]);
    if (end === '') break;
  }
  const [header, ...rows] = lines;
  return rows.map((cells) =>
    Object.fromEntries(header!.map((column, at) => [column, cells[at]!] as const).filter(([, cell]) => cell !== ''))
  );
}

const enveloped = (inside: string) =>
  `<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Body>${inside}</SOAP-ENV:Body></SOAP-ENV:Envelope>`;
export const fault = () =>
  new Response(enveloped('<SOAP-ENV:Fault><faultcode>SOAP-ENV:Server</faultcode><faultstring>Page index</faultstring></SOAP-ENV:Fault>'), {
    status: 500,
  });

type Outside = 'fault' | 'empty' | 'nearest';
interface Service {
  base?: string;
  /** Every entry of `getArticles` or `getPrices`, as MÖVE writes it. */
  entries?: string[];
  pageSize?: number;
  /** The number of the first page, and what MÖVE does with one before it or past the end. */
  first?: 0 | 1;
  outside?: Outside;
  /** What it does with a page before the first, where that is something else. */
  before?: Outside;
  /** Pages MÖVE leaves entries out of, though more follow. */
  thinned?: number[];
  emptied?: number[];
  /** Pages MÖVE refuses, always or the first time, though smaller ones of the same entries answer. */
  broken?: number[];
  flaky?: number[];
  /** Entries, by their place in the list, that spoil every page they are on. */
  spoiled?: number[];
  /** How many calls MÖVE answers before it refuses all. */
  dies?: number;
  /** The smallest page MÖVE hands out. */
  smallest?: number;
}

/** MÖVE's article service over these entries, and what it was asked. */
export function articleService({
  base = '',
  entries = [],
  pageSize = 2,
  first = 0,
  outside = 'empty',
  before = outside,
  thinned = [],
  emptied = [],
  broken = [],
  flaky = [],
  spoiled = [],
  dies = Infinity,
  smallest = 1,
}: Service = {}) {
  const asked: { name: string; body: string; page: number }[] = [];
  const failing = [...flaky];
  const fetcher = (async (_url: string | URL | Request, init: RequestInit = {}) => {
    const body = String(init.body);
    const name = /<v4:(\w+)Request>/.exec(body)![1]!;
    const page = Number(/<v4:pageNumber>(-?\d+)</.exec(body)?.[1] ?? 0);
    const size = Number(/<v4:pageSize>(\d+)</.exec(body)?.[1] ?? pageSize);
    asked.push({ name, body, page });
    const leftOf = (number: number, all: string[]) => {
      if (emptied.includes(number)) return [];
      return thinned.includes(number) ? all.slice(1) : all;
    };
    const answer = (inside: string) =>
      new Response(
        enveloped(`<ns2:${name}Response xmlns:ns2="http://www.ametras.com/moeve/shop/service/v4/">${inside}</ns2:${name}Response>`)
      );
    if (name === 'getBaseData') return answer(base);
    if (asked.length > dies || size < smallest) return fault();
    if (size === pageSize && broken.includes(page)) return fault();
    if (size === pageSize && failing.includes(page)) {
      failing.splice(failing.indexOf(page), 1);
      return fault();
    }
    const last = Math.max(0, Math.ceil(entries.length / size) - 1);
    let at = page - first;
    if (at < 0 || at > last) {
      const kind = at < 0 ? before : outside;
      if (kind === 'fault') return fault();
      if (kind === 'empty') at = Infinity;
      else at = Math.min(last, Math.max(0, at));
    }
    if (spoiled.some((place) => place >= at * size && place < (at + 1) * size)) return fault();
    const shown = at === Infinity ? [] : entries.slice(at * size, (at + 1) * size);
    const page_ = `<page><number>${page}</number><elements>${shown.length}</elements></page>`;
    return answer(leftOf(page, shown).join('') + page_);
  }) as typeof fetch;
  const service: ArticleService = createArticleService(
    { url: 'https://articles.example.test/ws/v4/shop', companyId: 1, storeId: 501 },
    { fetcher, pageSize }
  );
  return { asked, service };
}

export const text = (name: string, value: string, { lang = 'de', id = '1' } = {}) =>
  `<${name} lang="${lang}" id="${id}">${value}</${name}>`;
const numbered = (number: number, version = 1) => `<articleNumber>${number}</articleNumber><articleVersion>${version}</articleVersion>`;
export const article = (number: number, inside = '', { active = 'A', name = `Sessel ${number}` } = {}) =>
  `<article><articleId>${numbered(number)}</articleId>${text('articleName', name)}<active>${active}</active>${inside}</article>`;
export const unlisted = (number: number) => `<unlisted>${numbered(number)}</unlisted>`;
export const priced = (number: number, ...periods: string[]) =>
  `<articlePrices><articleInformation>${numbered(number)}</articleInformation>${periods.join('')}</articlePrices>`;
const amounts = (sales: string, uvp: string) =>
  `<salesPrice>${sales}</salesPrice><salesPrice2>0</salesPrice2><recommendedRetailPrice>${uvp}</recommendedRetailPrice>`;
export const period = (from: string, to: string, base: string, { ad, uvp = '0' }: { ad?: string; uvp?: string } = {}) =>
  `<price>${ad ? `<advertisingPrice>${amounts(ad, '0')}</advertisingPrice>` : ''}<basePrice>${amounts(base, uvp)}</basePrice><timescope><from>${from}</from>${to && `<to>${to}</to>`}</timescope></price>`;

const attribute = (key: string, type = 'text', more: object = {}) => ({
  key,
  type,
  perLanguage: false,
  multiple: false,
  unit: null,
  ...more,
});
const FAMILIES: Record<string, { key: string; attributes: object[] }> = {
  f1: {
    key: 'default',
    attributes: [
      attribute('name', 'text', { perLanguage: true }),
      attribute('description', 'richText', { perLanguage: true }),
      attribute('brand'),
      attribute('color', 'select', { perLanguage: true }),
      attribute('width', 'numberWithUnit', { unit: 'cm' }),
      attribute('season'),
      attribute('freeShipping', 'boolean'),
      attribute('countOfPackages', 'integer'),
    ],
  },
  f2: { key: 'sofas', attributes: [attribute('name', 'text', { perLanguage: true })] },
};
export const LISTS = [
  { id: 'l1', key: 'retail', kind: 'regular', currency: 'EUR' },
  { id: 'l2', key: 'sale', kind: 'sale', currency: 'EUR' },
  { id: 'l3', key: 'uvp', kind: 'recommended', currency: 'EUR' },
  { id: 'l4', key: 'swiss', kind: 'regular', currency: 'CHF' },
];

interface Variant {
  sku: string;
  isLinked: boolean;
  code?: string;
  family?: string;
  enabled?: string;
  cells: Row;
}
interface CategoryRow {
  id: string;
  key: string;
  parentId: string | null;
  label: Record<string, string>;
  description: object;
  slugs: Record<string, string>;
  revision: number;
}

/** Productr as far as the syncs ask it, keeping what is written to it as its import does. */
export function productrWith({
  variants = [],
  held = [],
  refuses = () => undefined,
  maxDepth = 99,
  isCut = false,
}: {
  variants?: { sku: string; isLinked?: boolean; code?: string; family?: string; enabled?: string }[];
  /** Prices on the lists, the sale list where none is named. */
  held?: ({ list?: string } & Record<string, unknown>)[];
  refuses?: (row: Row) => { problem: string; column: string | null } | undefined;
  maxDepth?: number;
  isCut?: boolean;
} = {}) {
  const store = new Map<string, Variant>(
    variants.map((one) => [one.sku, { isLinked: true, cells: {}, family: 'f1', enabled: 'true', ...one }])
  );
  const categories: CategoryRow[] = [];
  const imports: Row[][] = [];
  const writes: string[] = [];
  const prices: unknown[] = [];
  let last = { created: 0, changed: 0, failed: 0, failures: [] as object[] };
  const refused = (field: string) => json(400, { error: 'refused', field });
  const depthOf = (id: string | null | undefined): number => (id ? 1 + depthOf(categories.find((one) => one.id === id)?.parentId) : 0);

  function take(row: Row): { problem: string; column: string | null } | undefined {
    const refusal = refuses(row);
    if (refusal) return refusal;
    const { external_id: link, variant_id: id, sku, product_code: code, family, enabled, ...cells } = row;
    const variant = [...store.values()].find((one) => `v-${one.sku}` === id || one.sku === sku || (one.isLinked && one.sku === link));
    if (!variant && !(sku && family)) return { problem: 'noProduct', column: null };
    const known = FAMILIES[variant?.family ?? 'f1']!.attributes as { key: string }[];
    const isColumn = (name: string) =>
      /^(?:gtin|categories|(?:price|stock):.*)$/.test(name) || known.some(({ key }) => key === name.split('.')[0]);
    const unknown = Object.keys(cells).find((name) => !isColumn(name));
    if (unknown) return { problem: 'unknownAttribute', column: unknown };
    const taken = variant ?? { sku: sku!, isLinked: true, code, family: 'f1', cells: {} };
    if (variant) last.changed += 1;
    else last.created += 1;
    Object.assign(taken, { isLinked: true, ...(enabled && { enabled }) });
    Object.assign(taken.cells, cells);
    store.set(taken.sku, taken);
    return undefined;
  }

  const fetcher = (async (url: string | URL | Request, { method = 'GET', body }: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(String(url));
    const [root, id, action] = pathname.split('/v1/api/')[1]!.split('/');
    const sent = () => JSON.parse(String(body)) as Record<string, never>;
    switch (root) {
      case 'categories': {
        if (method === 'GET') {
          if (searchParams.has('treeId')) return json(200, { categories: categories.filter((one) => one.parentId), categoriesMore: isCut });
          return json(200, { trees: categories.filter((one) => !one.parentId) });
        }
        const change = sent() as unknown as CategoryRow;
        const row = categories.find((one) => one.id === id);
        if (!row) {
          if (depthOf(change.parentId) >= maxDepth) return refused('parentId: tooDeep');
          const slugs = change.slugs ?? { '': change.key };
          if (categories.some((one) => Object.entries(slugs).some(([language, slug]) => one.slugs[language] === slug)))
            return refused('slugs: slugTaken');
          categories.push({ ...change, id: `id-${change.key}`, parentId: change.parentId ?? null, description: {}, slugs, revision: 1 });
          writes.push(`create ${change.key}`);
          return json(201, { id: `id-${change.key}`, revision: 1 });
        }
        if (change.revision !== row.revision) return json(409, {});
        const isBelow = (from: string | null | undefined): boolean =>
          from === id || (!!from && isBelow(categories.find((one) => one.id === from)?.parentId));
        if (action === 'move' && isBelow(change.parentId)) return refused('parentId: badParent');
        Object.assign(row, change, { revision: row.revision + 1 });
        writes.push(`${action ?? 'update'} ${row.key}`);
        return json(200, { id, revision: row.revision });
      }
      case 'file-columns':
        return json(200, { locales: ['de', 'en'] });
      case 'families':
        if (id !== undefined) return json(200, FAMILIES[id]);
        return json(200, { families: Object.entries(FAMILIES).map(([one, { key }]) => ({ id: one, key })) });
      case 'external-ids':
        return json(200, {
          found: (sent().ids as string[])
            .filter((one) => store.get(one)?.isLinked)
            .map((one) => ({ externalId: one, recordId: `v-${one}` })),
        });
      case 'stock':
        return json(200, {
          items: searchParams
            .get('skus')!
            .split(',')
            .map((sku) => ({ sku, known: store.has(sku), sources: [] })),
        });
      case 'products': {
        if (id !== 'search') return json(200, { product: { family: { id: store.get(id!.slice(2))!.family } } });
        const search = sent().search as string;
        const found = [...store.values()].filter(({ sku, code }) => sku.includes(search) || code?.includes(search));
        return json(200, { products: found.map(({ sku, code }) => ({ id: `p-${sku}`, modelCode: code ?? null })) });
      }
      case 'price-lists':
        return id === undefined ? json(200, { lists: LISTS }) : json(200, { prices: held.filter(({ list = 'l2' }) => list === id) });
      case 'prices':
        prices.push(method === 'PUT' ? sent() : { removed: Object.fromEntries(searchParams) });
        return json(200, {});
      case 'imports': {
        if (action === 'start') {
          last = { created: 0, changed: 0, failed: 0, failures: [] };
          for (const [at, row] of imports.at(-1)!.entries()) {
            const failure = take(row);
            if (failure) last.failures.push({ row: at + 2, ...failure });
          }
          last.failed = last.failures.length;
          last.failures = last.failures.slice(0, 20);
          return json(200, { id });
        }
        imports.push(rowsIn(String(body)));
        return json(201, { id: 'run', total: imports.at(-1)!.length, file: { suggested: [] } });
      }
      default:
        return json(200, { status: 'done', ...last });
    }
  }) as typeof fetch;
  return { store, categories, imports, writes, prices, client: createProductrClient('prt_x', { fetcher }) };
}

/** A log that is asked for what it said. */
export function readableLog() {
  const log = logger();
  return { log: log as never, says: (part: string) => log.lines.find(({ message }) => message.includes(part))?.fields, lines: log.lines };
}
