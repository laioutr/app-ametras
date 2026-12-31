import { z } from 'zod/v4';
import { useRuntimeConfig } from '#imports';
import { defineAmetras } from '../middleware/defineAmetras';
import { ordersAccessOf } from '../orders/ordersAccess';
import { syncOrderStatus } from '../orders/syncOrderStatus';

export default defineAmetras.task({
  name: 'sync-order-status',
  description:
    'Takes what MÖVE shipped of the orders it was handed, with its tracking numbers, over into Checkoutr. A cancellation is only reported.',
  input: z.object({}),
  on: { cron: '17 * * * *' },
  timeout: '1h',
  // It fails over what a person has to see to, which a second attempt does not change.
  retries: 0,
  concurrency: { max: 1, whenFull: 'skip' },
  run: async (_input, ctx) => {
    const access = ordersAccessOf(useRuntimeConfig(), ctx);
    if (!access) return undefined;
    const { clients, settings } = access;
    const done = await syncOrderStatus(clients, ctx.log, { decimalPoint: settings.moeveDecimalPoint });
    ctx.log.info('Order status taken over', done);
    return done;
  },
});
