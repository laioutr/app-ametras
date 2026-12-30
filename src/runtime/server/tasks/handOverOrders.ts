import { z } from 'zod/v4';
import { useNitroApp, useRuntimeConfig } from '#imports';
import { createCheckoutrClient } from '../checkoutr/client';
import { defineAmetras } from '../middleware/defineAmetras';
import { moeveAccessOf } from '../moeve/access';
import { createMoeveClient } from '../moeve/client';
import { handOverOrders } from '../orders/handOverOrders';
import { orderCodesOf } from '../orders/orderCodes';
import { pairsIn } from '../orders/pairs';
import { startOfOrders } from '../orders/startOfOrders';
import { settingsIfSet } from '../settings';

export default defineAmetras.task({
  name: 'hand-over-orders',
  description: "Hands Checkoutr's paid orders over to MÖVE as sales contracts, from the day the settings name.",
  // Text, not a list: zod keeps an issue for every wrong element of one, without an end.
  input: z.object({
    inMoeve: z
      .string()
      .max(20_000)
      .optional()
      .describe(
        'Orders that are in MÖVE already, with commas between them, each with contract, type and customer number: 1001=1234567-1-998877. A number alone is marked as done by hand and not followed.'
      ),
  }),
  on: { cron: '*/5 * * * *' },
  timeout: '1h',
  retries: 0,
  concurrency: { max: 1, whenFull: 'skip' },
  run: async ({ inMoeve }, { log, signal }) => {
    const settings = settingsIfSet(useRuntimeConfig(), log);
    if (!settings) return undefined;
    if (!settings.checkoutrToken || !settings.checkoutrOrdersFrom) {
      log.info('No orders are handed over: the settings name no Checkoutr token or no day to begin');
      return undefined;
    }
    const from = startOfOrders(settings.checkoutrOrdersFrom);
    if (from.getTime() > Date.now()) {
      log.info('No orders are handed over yet', { from: from.toISOString() });
      return undefined;
    }
    const { hooks } = useNitroApp();
    const clients = {
      moeve: createMoeveClient(moeveAccessOf(settings), { signal }),
      checkoutr: createCheckoutrClient(settings.checkoutrToken, { signal }),
    };
    const done = await handOverOrders(clients, log, {
      from,
      codes: orderCodesOf(settings),
      inMoeve: pairsIn(inMoeve),
      mapOrder: (context) => hooks.callHook('ametras:order', context),
    });
    log.info('Orders handed over', done);
    return done;
  },
});
