import { setTimeout } from 'node:timers/promises';
import type { ImportRun, ProductrClient } from '../productr/client';
import { ProductrError } from '../productr/productrError';
import { ProductrRefusal } from '../productr/productrRefusal';

const POLL_MS = 2000;
/** Far longer than such a file takes. */
const WAIT_MS = 15 * 60_000;

/** What a write answers, or undefined while other files keep Productr busy. */
async function unlessBusy<T>(write: () => Promise<T>): Promise<T | undefined> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof ProductrRefusal && /(?:^|: )busy$/.test(error.reason)) return undefined;
    throw error;
  }
}

/** Has Productr read the file and waits for the end. It writes only what differs from what it holds. */
export async function importStock(
  productr: ProductrClient,
  csv: string,
  { signal, pollMs = POLL_MS }: { signal?: AbortSignal; pollMs?: number } = {}
): Promise<ImportRun> {
  let uploaded: Awaited<ReturnType<ProductrClient['uploadImport']>> | undefined;
  let isStarted = false;
  for (let waited = 0; waited <= WAIT_MS; waited += pollMs) {
    uploaded ??= await unlessBusy(() => productr.uploadImport(csv));
    if (uploaded && !isStarted) {
      const { id, columns, total } = uploaded;
      const ignored = columns.filter(({ target }) => target.kind === 'ignore').map(({ column }) => column);
      if (ignored.length > 0) throw new ProductrError(`Productr has no place for the column ${ignored.join(', ')}.`);
      isStarted = (await unlessBusy(() => productr.startImport(id, columns, total))) !== undefined;
    }
    await setTimeout(pollMs, undefined, { signal });
    if (!uploaded || !isStarted) continue;
    const run = await productr.importRun(uploaded.id);
    if (run.status === 'failed') throw new ProductrError('Productr gave up an import. The next run brings the stock again.');
    if (run.status === 'done') return run;
  }
  throw new ProductrError('Productr did not finish an import in time. The next run brings the stock again.');
}
