import { ProductrConflict } from './productrConflict';
import { ProductrError } from './productrError';
import { ProductrRefusal } from './productrRefusal';
import { ProductrUnreadable } from './productrUnreadable';
import { inParts } from '../inParts';
import { type ApiAnswer, apiCaller, type ApiOptions, fieldsOf } from '../laioutrApi';

/** Productr's public API. */
export const PRODUCTR_URL = 'https://api.laioutr.cloud/pim/v1/api';

/** What a column of an uploaded file is read as, as Productr suggests it by the column's name. */
export interface ImportColumn {
  column: string;
  target: { kind: string };
}

export interface ImportRun {
  status: string;
  created: number;
  changed: number;
  failed: number;
  /** The first of the rows refused; the file's header is row 1. */
  failures: { row: number; problem: string; column: string | null }[];
}

export interface HeldVariant {
  id: string;
  sku: string | null;
}

/** An attribute of a family, as far as an import needs to know it. */
export interface Attribute {
  key: string;
  type: string;
  perLanguage: boolean;
  multiple: boolean;
  unit?: string | null;
}

export interface FamilyDetail {
  attributes: Attribute[];
  /** Whether Productr cut the attributes, as it cuts every long answer. */
  attributesMore: boolean;
}

/** A category of a tree; the root is none of them. */
export interface Category {
  id: string;
  key: string;
  parentId: string | null;
  label: Record<string, string>;
  description: Record<string, string>;
  /** Names the state a change was read at; Productr refuses one made since. */
  revision: number;
}
export type Written = Pick<Category, 'id' | 'revision'>;

export interface PriceList {
  id: string;
  key: string;
  currency: string;
  /** `regular`, `sale`, `recommended` or `cost`. */
  kind: string;
}

/** A price on a list, in minor units. */
export interface ListedPrice {
  variantId: string;
  price: { amount: number };
  minQuantity: number;
  validFrom: string | null;
  validTo: string | null;
  /** `connector` for one written with a connected system's token. */
  originKind: string;
}

/** Which price of one unit without a start is meant. */
interface PriceNamed {
  variantId: string;
  priceListId: string;
  amount: number;
}

export interface ProductrClient {
  /** The languages of the project. */
  fileColumns(): Promise<{ locales: string[] }>;
  categoryTrees(): Promise<Pick<Category, 'id' | 'key' | 'label' | 'revision'>[]>;
  categoriesOf(treeId: string): Promise<Category[]>;
  /** Without a parent it makes a tree of its own. */
  createCategory(category: {
    key: string;
    label: Record<string, string>;
    parentId?: string;
    slugs?: Record<string, string>;
  }): Promise<Written>;
  updateCategory(id: string, change: { label: Record<string, string>; revision: number }): Promise<Written>;
  moveCategory(id: string, to: { parentId: string; revision: number }): Promise<Written>;
  familyId(key: string): Promise<string | undefined>;
  family(id: string): Promise<FamilyDetail>;
  /** The variants linked to these articles, by them. */
  linkedVariants(skus: readonly string[]): Promise<Map<string, string>>;
  /** Those of the SKUs that a variant holds. */
  heldSkus(skus: readonly string[]): Promise<Set<string>>;
  /** The product with this code, or the only one Productr finds by the SKU. */
  productIdOf(sku: string, code: string): Promise<string | undefined>;
  /** The family a product is in. */
  familyIdOf(productId: string): Promise<string | undefined>;
  priceLists(): Promise<PriceList[]>;
  /** Every current price of a list. */
  pricesOf(priceListId: string): Promise<ListedPrice[]>;
  setPrice(price: PriceNamed & { validTo: string | null }): Promise<unknown>;
  /** `amount` is the one read; Productr refuses the removal where it holds another by now. */
  removePrice(price: PriceNamed): Promise<unknown>;
  /** The keys of the stock sources in use; of a disabled one Productr does not say what it holds. */
  stockSources(): Promise<string[]>;
  /** The variants of every product, a product at a time. */
  variants(): AsyncGenerator<HeldVariant[]>;
  /** What each stock source in use holds of these SKUs, by both; a source without an entry holds none. */
  stockOf(skus: readonly string[]): Promise<Map<string, Map<string, number>>>;
  uploadImport(csv: string): Promise<{ id: string; total: number; columns: ImportColumn[] }>;
  startImport(id: string, columns: ImportColumn[], total: number): Promise<unknown>;
  importRun(id: string): Promise<ImportRun>;
}

/** Productr answers no more SKUs at once. */
const SKUS_PER_READ = 100;
const LINKS_PER_READ = 100;
/**
 * What a tree may grow to: Productr cuts its answer near 200,000 bytes, and translations, product counts and texts a person
 * adds there take room too.
 */
export const TREE_BYTES = 160_000;
/** Far more pages than any catalogue has. */
const MAX_PAGES = 20_000;

const unreadable = () => new ProductrUnreadable('Productr gave an answer that cannot be read.');

export function createProductrClient(token: string, options: ApiOptions = {}): ProductrClient {
  const unanswered = () => new ProductrError('Productr did not answer. Try again later.');
  const call = apiCaller(PRODUCTR_URL, token, unanswered, options);

  function read(method: string, { status, text }: ApiAnswer): Record<string, unknown> {
    if (status === 401) throw new ProductrError('Productr refused the token: it is wrong, revoked or expired. Issue a new one.');
    if (status === 403) throw new ProductrError('The Productr token lacks a scope this app needs.');
    if (status === 409 || (status === 404 && method === 'DELETE')) throw new ProductrConflict();
    const fields = fieldsOf(text);
    if (status === 400) {
      // An upload names its problems as the pages do.
      const [first] = Array.isArray(fields.problems) ? (fields.problems as { path?: unknown; problem?: unknown }[]) : [];
      throw new ProductrRefusal([first?.path, first?.problem].filter(Boolean).join(': ') || String(fields.field ?? status));
    }
    if (status !== 200 && status !== 201) throw new ProductrError(`Productr gave an unexpected answer (${status}).`);
    return fields;
  }

  const ask = async (method: string, path: string, body?: object | string) => read(method, await call(method, path, body));

  async function write(method: string, path: string, body: object): Promise<Written> {
    const { id, revision } = await ask(method, path, body);
    if (typeof id !== 'string' || typeof revision !== 'number') throw unreadable();
    return { id, revision };
  }

  async function everyPage<T>(path: string, name: string): Promise<T[]> {
    const all: T[] = [];
    for await (const records of pages(path, name)) all.push(...(records as T[]));
    return all;
  }

  async function listIn<T>(path: string, name: string, body?: object): Promise<T[]> {
    const { [name]: records } = await ask(body ? 'POST' : 'GET', path, body);
    if (!Array.isArray(records)) throw unreadable();
    return records as T[];
  }

  const stockItems = (skus: readonly string[]) =>
    listIn<{ sku: string; known?: boolean; sources: { source: string; quantity: number }[] }>(
      `stock?${new URLSearchParams({ skus: skus.join(',') })}`,
      'items'
    );

  async function* pages(path: string, name: string): AsyncGenerator<unknown[]> {
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer = await call('GET', after === undefined ? path : `${path}?${new URLSearchParams({ after })}`);
      // Deleted since the list was read.
      if (answer.status === 404) return;
      const { [name]: records, next } = read('GET', answer);
      if (!Array.isArray(records)) throw unreadable();
      yield records as unknown[];
      if (typeof next !== 'string') return;
      after = next;
    }
    throw new ProductrError(`Productr did not come to an end of its ${name}.`);
  }

  return {
    async fileColumns() {
      const { locales } = await ask('GET', 'file-columns');
      if (!Array.isArray(locales)) throw unreadable();
      return { locales: locales as string[] };
    },
    categoryTrees: () => listIn('categories', 'trees'),
    async categoriesOf(treeId) {
      const { categories, categoriesMore } = await ask('GET', `categories?${new URLSearchParams({ treeId })}`);
      if (!Array.isArray(categories)) throw unreadable();
      // Productr cuts a long answer and has no way to read on; a sync over a part of the tree would make the rest twice.
      if (categoriesMore === true) {
        throw new ProductrError(`The category tree is larger than Productr hands out at once (${categories.length} read).`);
      }
      return categories as Category[];
    },
    createCategory: (category) => write('POST', 'categories', category),
    updateCategory: (id, change) => write('PUT', `categories/${id}`, change),
    moveCategory: (id, to) => write('POST', `categories/${id}/move`, { ...to, position: 'last' }),
    familyId: async (key) =>
      (await everyPage<{ id: string; key: string }>('families', 'families')).find((family) => family.key === key)?.id,
    async family(id) {
      const { attributes, attributesMore } = await ask('GET', `families/${id}`);
      if (!Array.isArray(attributes)) throw unreadable();
      return { attributes: attributes as Attribute[], attributesMore: attributesMore === true };
    },
    async linkedVariants(skus) {
      const linked = new Map<string, string>();
      for (const ids of inParts(skus, LINKS_PER_READ)) {
        const found = await listIn<{ externalId: string; recordId: string }>('external-ids/lookup', 'found', {
          recordType: 'variant',
          ids,
        });
        for (const { externalId, recordId } of found) linked.set(externalId, recordId);
      }
      return linked;
    },
    async heldSkus(skus) {
      const held = new Set<string>();
      for (const part of inParts(skus, SKUS_PER_READ)) for (const { sku, known } of await stockItems(part)) if (known) held.add(sku);
      return held;
    },
    async productIdOf(sku, code) {
      const products = await listIn<{ id: string; modelCode: string | null }>('products/search', 'products', { search: sku });
      return (products.find(({ modelCode }) => modelCode === code) ?? (products.length === 1 ? products[0] : undefined))?.id;
    },
    async familyIdOf(productId) {
      const { family } = Object((await ask('GET', `products/${encodeURIComponent(productId)}`)).product) as {
        family?: { id: string } | null;
      };
      return family?.id;
    },
    priceLists: () => everyPage('price-lists', 'lists'),
    pricesOf: (priceListId) => everyPage(`price-lists/${priceListId}`, 'prices'),
    setPrice: ({ validTo, ...price }) => ask('PUT', 'prices', { ...price, ...(validTo !== null && { validTo }) }),
    // Named in the address: Productr reads no body of a removal.
    removePrice: ({ variantId, priceListId, amount }) =>
      ask('DELETE', `prices?${new URLSearchParams({ variantId, priceListId, amount: String(amount) })}`),
    async stockSources() {
      const keys: string[] = [];
      for await (const sources of pages('stock-sources', 'sources')) {
        keys.push(...(sources as { key: string; enabled?: boolean }[]).filter(({ enabled }) => enabled !== false).map(({ key }) => key));
      }
      return keys;
    },
    async *variants() {
      for await (const products of pages('products', 'products')) {
        for (const { id } of products as { id: string }[]) {
          for await (const variants of pages(`products/${encodeURIComponent(id)}/variants`, 'variants')) yield variants as HeldVariant[];
        }
      }
    },
    async stockOf(skus) {
      const held = new Map<string, Map<string, number>>();
      for (const part of inParts(skus, SKUS_PER_READ)) {
        for (const { sku, sources } of await stockItems(part)) {
          held.set(sku, new Map(sources.map(({ source, quantity }) => [source, quantity])));
        }
      }
      return held;
    },
    async uploadImport(csv) {
      const { id, total, file } = await ask('POST', `imports?${new URLSearchParams({ name: 'ametras.csv' })}`, csv);
      const { suggested } = Object(file) as { suggested?: unknown };
      if (typeof id !== 'string' || typeof total !== 'number' || !Array.isArray(suggested)) throw unreadable();
      return { id, total, columns: suggested as ImportColumn[] };
    },
    startImport: (id, columns, total) => ask('POST', `imports/${id}/start`, { mapping: { columns }, expected: total }),
    async importRun(id) {
      const run = await ask('GET', `file-runs/${id}`);
      if (typeof run.status !== 'string' || !Array.isArray(run.failures)) throw unreadable();
      return run as unknown as ImportRun;
    },
  };
}
