import type { ImportRun, ProductrClient } from '../productr/client';
import { importCsv, type ImportOptions } from '../productr/importCsv';
import { ProductrError } from '../productr/productrError';

/** Has Productr take the stock over. A file whose columns it does not know is not started. */
export async function importStock(productr: ProductrClient, csv: string, options: ImportOptions = {}): Promise<ImportRun> {
  const onRead = (ignored: string[]) => {
    if (ignored.length > 0) throw new ProductrError(`Productr has no place for the column ${ignored.join(', ')}.`);
  };
  return (await importCsv(productr, csv, { ...options, onRead })).run;
}
