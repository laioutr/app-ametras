import { z } from 'zod/v4';
import { useNitroApp, useRuntimeConfig } from '#imports';
import { defineAmetras } from '../middleware/defineAmetras';
import { handOverOrders } from '../orders/handOverOrders';
import { orderCodesOf } from '../orders/orderCodes';
import { ordersAccessOf } from '../orders/ordersAccess';
import { pairsIn } from '../orders/pairs';
import { startOfOrders } from '../orders/startOfOrders';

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
  run: async ({ inMoeve }, ctx) => {
    const access = ordersAccessOf(useRuntimeConfig(), ctx);
    if (!access) return undefined;
    const { clients, settings } = access;
    if (!settings.checkoutrOrdersFrom) {
      ctx.log.info('No orders are handed over: the settings name no day to begin');
      return undefined;
    }
    const from = startOfOrders(settings.checkoutrOrdersFrom);
    if (from.getTime() > Date.now()) {
      ctx.log.info('No orders are handed over yet', { from: from.toISOString() });
      return undefined;
    }
    const { hooks } = useNitroApp();
    const done = await handOverOrders(clients, ctx.log, {
      from,
      codes: orderCodesOf(settings),
      inMoeve: pairsIn(inMoeve),
      mapOrder: (context) => hooks.callHook('ametras:order', context),
    });
    ctx.log.info('Orders handed over', done);
    return done;
  },
});
