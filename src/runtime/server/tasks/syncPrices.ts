import { z } from 'zod/v4';
import { useRuntimeConfig } from '#imports';
import { createArticleService } from '../articles/articleService';
import { articleAccessOf } from '../articles/articleSettings';
import { changesSince } from '../articles/changesSince';
import { defineAmetras } from '../middleware/defineAmetras';
import { readPriceLists } from '../prices/priceLists';
import { syncPrices } from '../prices/syncPrices';
import { createProductrClient } from '../productr/client';
import { settingsIfSet } from '../settings';
import { withDeadline } from '../withDeadline';

/** Right after midnight, when prices begin and end, and once more should that run have failed. */
const HOURS_OF_EVERYTHING = [0, 5];

export default defineAmetras.task({
  name: 'sync-prices',
  description: "Writes MÖVE's changed prices into Productr's price lists. Every price right after midnight.",
  input: z.object({
    everything: z.boolean().optional().describe('Reads every price instead of the changed ones. Run it once after the first products.'),
  }),
  on: { cron: { expression: '5 * * * *', timeZone: 'Europe/Berlin' } },
  timeout: '1h',
  // The next run is soon enough.
  retries: 0,
  concurrency: { max: 1, whenFull: 'skip' },
  run: ({ everything }, { log, signal: ended }) =>
    withDeadline(ended, async (signal) => {
      const settings = settingsIfSet(useRuntimeConfig(), log);
      if (!settings) return undefined;
      const access = articleAccessOf(settings);
      const productr = createProductrClient(settings.productrToken, { signal });
      const lists = access && (await readPriceLists(productr, settings));
      if (!access || !lists || Object.keys(lists).length === 0) {
        log.info('No prices are taken over: the setting Article service address is empty, or every price list is');
        return undefined;
      }
      const done = await syncPrices({ articles: createArticleService(access, { signal, log }), productr }, log, {
        lists,
        ...changesSince(new Date(), HOURS_OF_EVERYTHING, everything),
        signal,
      });
      log.info('Prices taken over', done);
      return done;
    }),
});
