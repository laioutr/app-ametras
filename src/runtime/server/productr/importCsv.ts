import { setTimeout } from 'node:timers/promises';
import { ProductrError } from './productrError';
import { ProductrRefusal } from './productrRefusal';
import type { ImportRun, ProductrClient } from './client';

const POLL_MS = 2000;
/** Far longer than such a file takes. */
const WAIT_MS = 15 * 60_000;

export interface ImportOptions {
  signal?: AbortSignal;
  pollMs?: number;
}

/** What a write answers, or undefined while other files keep Productr busy: that says nothing about this one. */
async function unlessBusy<T>(write: () => Promise<T>): Promise<T | undefined> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof ProductrRefusal && /(?:^|: )busy$/.test(error.reason)) return undefined;
    throw error;
  }
}

/**
 * Has Productr read the file and waits for the end. It writes only what differs from what it holds. `onRead` hears of the
 * columns it has no place for before anything is written.
 */
export async function importCsv(
  productr: ProductrClient,
  csv: string,
  { signal, pollMs = POLL_MS, onRead }: ImportOptions & { onRead?: (ignored: string[]) => void } = {}
): Promise<{ run: ImportRun; ignored: string[] }> {
  let uploaded: Awaited<ReturnType<ProductrClient['uploadImport']>> | undefined;
  let ignored: string[] = [];
  let isStarted = false;
  for (let waited = 0; waited <= WAIT_MS; waited += pollMs) {
    uploaded ??= await unlessBusy(() => productr.uploadImport(csv));
    if (uploaded && !isStarted) {
      const { id, columns, total } = uploaded;
      ignored = columns.filter(({ target }) => target.kind === 'ignore').map(({ column }) => column);
      onRead?.(ignored);
      isStarted = (await unlessBusy(() => productr.startImport(id, columns, total))) !== undefined;
    }
    await setTimeout(pollMs, undefined, { signal });
    if (!uploaded || !isStarted) continue;
    const run = await productr.importRun(uploaded.id);
    if (run.status === 'failed') throw new ProductrError('Productr gave up an import. The next run brings its rows again.');
    if (run.status === 'done') return { run, ignored };
  }
  throw new ProductrError('Productr did not finish an import in time. The next run brings its rows again.');
}
