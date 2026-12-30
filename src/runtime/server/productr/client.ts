import { ProductrError } from './productrError';
import { apiCaller, type ApiOptions, fieldsOf } from '../laioutrApi';

/** Productr's public API. */
export const PRODUCTR_URL = 'https://api.laioutr.cloud/pim/v1/api';

export interface ProductrClient {
  /** The keys of the stock sources an import can name. */
  stockSources(): Promise<string[]>;
}

export function createProductrClient(token: string, options: ApiOptions = {}): ProductrClient {
  const unanswered = () => new ProductrError('Productr did not answer. Try again later.');
  const call = apiCaller(PRODUCTR_URL, token, unanswered, options);

  async function read(path: string): Promise<Record<string, unknown>> {
    const { status, text } = await call('GET', path);
    if (status === 401) throw new ProductrError('Productr refused the token: it is wrong, revoked or expired. Issue a new one.');
    if (status === 403) throw new ProductrError('The Productr token lacks a scope this app needs.');
    if (status !== 200) throw new ProductrError(`Productr gave an unexpected answer (${status}).`);
    return fieldsOf(text);
  }

  return {
    async stockSources() {
      const { sources } = await read('file-columns');
      if (!Array.isArray(sources)) throw new ProductrError('Productr gave an answer that cannot be read.');
      return (sources as { key: string }[]).map(({ key }) => key);
    },
  };
}
