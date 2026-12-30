import { ProductrError } from './productrError';
import { ProductrRefusal } from './productrRefusal';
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
  changed: number;
  failed: number;
  /** The first of the rows refused; the file's header is row 1. */
  failures: { row: number; problem: string }[];
}

export interface HeldVariant {
  id: string;
  sku: string | null;
}

export interface ProductrClient {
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
/** Far more pages than any catalogue has. */
const MAX_PAGES = 20_000;

const unreadable = () => new ProductrError('Productr gave an answer that cannot be read.');

export function createProductrClient(token: string, options: ApiOptions = {}): ProductrClient {
  const unanswered = () => new ProductrError('Productr did not answer. Try again later.');
  const call = apiCaller(PRODUCTR_URL, token, unanswered, options);

  function read({ status, text }: ApiAnswer): Record<string, unknown> {
    if (status === 401) throw new ProductrError('Productr refused the token: it is wrong, revoked or expired. Issue a new one.');
    if (status === 403) throw new ProductrError('The Productr token lacks a scope this app needs.');
    const fields = fieldsOf(text);
    if (status === 400) {
      // An upload names its problems as the pages do.
      const [first] = Array.isArray(fields.problems) ? (fields.problems as { path?: unknown; problem?: unknown }[]) : [];
      throw new ProductrRefusal([first?.path, first?.problem].filter(Boolean).join(': ') || String(fields.field ?? status));
    }
    if (status !== 200 && status !== 201) throw new ProductrError(`Productr gave an unexpected answer (${status}).`);
    return fields;
  }

  const ask = async (method: string, path: string, body?: object | string) => read(await call(method, path, body));

  async function* pages(path: string, name: string): AsyncGenerator<unknown[]> {
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer = await call('GET', after === undefined ? path : `${path}?${new URLSearchParams({ after })}`);
      // Deleted since the list was read.
      if (answer.status === 404) return;
      const { [name]: records, next } = read(answer);
      if (!Array.isArray(records)) throw unreadable();
      yield records as unknown[];
      if (typeof next !== 'string') return;
      after = next;
    }
    throw new ProductrError(`Productr did not come to an end of its ${name}.`);
  }

  return {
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
        const { items } = await ask('GET', `stock?${new URLSearchParams({ skus: part.join(',') })}`);
        if (!Array.isArray(items)) throw unreadable();
        for (const { sku, sources } of items as { sku: string; sources: { source: string; quantity: number }[] }[]) {
          held.set(sku, new Map(sources.map(({ source, quantity }) => [source, quantity])));
        }
      }
      return held;
    },
    async uploadImport(csv) {
      const { id, total, file } = await ask('POST', `imports?${new URLSearchParams({ name: 'ametras-stock.csv' })}`, csv);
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
