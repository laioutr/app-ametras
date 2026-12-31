import { z } from 'zod/v4';
import { useNitroApp, useRuntimeConfig } from '#imports';
import { createArticleService } from '../articles/articleService';
import { articleAccessOf } from '../articles/articleSettings';
import { changesSince } from '../articles/changesSince';
import { defineAmetras } from '../middleware/defineAmetras';
import { createProductrClient } from '../productr/client';
import { namedAttributesOf } from '../products/attributeSetting';
import { readFamily } from '../products/familyModel';
import { syncProducts } from '../products/syncProducts';
import { settingsIfSet } from '../settings';
import { withDeadline } from '../withDeadline';

/** Hours of the night in which every article is read; the second makes up for a first that failed. */
const HOURS_OF_EVERYTHING = [1, 4];

export default defineAmetras.task({
  name: 'sync-products',
  description: "Takes MÖVE's categories and changed articles over into Productr. Every article at night.",
  input: z.object({
    everything: z.boolean().optional().describe('Reads every article instead of the changed ones. Run it after a change of the settings.'),
  }),
  on: { cron: { expression: '35 * * * *', timeZone: 'Europe/Berlin' } },
  timeout: '1h',
  // The next run is soon enough.
  retries: 0,
  concurrency: { max: 1, whenFull: 'skip' },
  run: ({ everything }, { log, signal: ended }) =>
    withDeadline(ended, async (signal) => {
      const settings = settingsIfSet(useRuntimeConfig(), log);
      if (!settings) return undefined;
      const access = articleAccessOf(settings);
      if (!access || !settings.productrFamily) {
        log.info('No products are taken over: the setting Article service address or Family is empty');
        return undefined;
      }
      const productr = createProductrClient(settings.productrToken, { signal });
      const family = await readFamily(productr, settings.productrFamily);
      const { hooks } = useNitroApp();
      const done = await syncProducts({ articles: createArticleService(access, { signal, log }), productr }, log, {
        family,
        named: namedAttributesOf(settings.moeveAttributes, family),
        ...changesSince(new Date(), HOURS_OF_EVERYTHING, everything),
        mapProduct: (context) => hooks.callHook('ametras:product', context),
        signal,
      });
      log.info('Products taken over', done);
      return done;
    }),
});
