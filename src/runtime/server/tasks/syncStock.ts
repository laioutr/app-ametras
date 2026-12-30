import { z } from 'zod/v4';
import { useRuntimeConfig } from '#imports';
import { defineAmetras } from '../middleware/defineAmetras';
import { moeveAccessOf } from '../moeve/access';
import { createMoeveClient } from '../moeve/client';
import { createProductrClient } from '../productr/client';
import { settingsIfSet } from '../settings';
import { checkSources, stockStoresOf } from '../stock/stockStores';
import { syncStock } from '../stock/syncStock';

export default defineAmetras.task({
  name: 'sync-stock',
  description: "Writes what MÖVE can sell of each article into Productr's stock sources, for the stores the settings name.",
  input: z.object({}),
  on: { cron: '*/15 * * * *' },
  timeout: '1h',
  // The next run is soon enough.
  retries: 0,
  concurrency: { max: 1, whenFull: 'skip' },
  run: async (_input, { log, signal }) => {
    const settings = settingsIfSet(useRuntimeConfig(), log);
    if (!settings) return undefined;
    const stores = stockStoresOf(settings.moeveStockStores);
    if (stores.length === 0) {
      log.info('No stock is taken over: the settings name no stores with stock');
      return undefined;
    }
    const productr = createProductrClient(settings.productrToken, { signal });
    checkSources(stores, await productr.stockSources());
    const moeve = createMoeveClient(moeveAccessOf(settings), { signal });
    const done = await syncStock({ moeve, productr }, log, { stores, decimalPoint: settings.moeveDecimalPoint, signal });
    log.info('Stock taken over', done);
    return done;
  },
});
