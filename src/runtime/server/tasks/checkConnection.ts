import { z } from 'zod/v4';
import { useRuntimeConfig } from '#imports';
import { checkConnection } from '../checkConnection';
import { createCheckoutrClient } from '../checkoutr/client';
import { defineAmetras } from '../middleware/defineAmetras';
import { moeveAccessOf } from '../moeve/access';
import { createMoeveClient } from '../moeve/client';
import { orderCodesOf } from '../orders/orderCodes';
import { startOfOrders } from '../orders/startOfOrders';
import { createProductrClient } from '../productr/client';
import { settingsOf } from '../settings';
import { checkSources, stockStoresOf } from '../stock/stockStores';

export default defineAmetras.task({
  name: 'check-connection',
  description:
    'Signs in at MÖVE and reads one thing of Productr and, where it is set up, of Checkoutr, and checks the settings of the orders. Changes nothing.',
  input: z.object({}),
  retries: 0,
  concurrency: { max: 1, whenFull: 'skip' },
  run: async (_input, { log, signal }) => {
    const settings = settingsOf(useRuntimeConfig());
    if (settings.checkoutrOrdersFrom) {
      startOfOrders(settings.checkoutrOrdersFrom);
      orderCodesOf(settings);
    }
    const stores = stockStoresOf(settings.moeveStockStores);
    const productr = createProductrClient(settings.productrToken, { signal });
    if (stores.length > 0) checkSources(stores, await productr.stockSources());
    const found = await checkConnection(
      createMoeveClient(moeveAccessOf(settings), { signal }),
      productr,
      settings.checkoutrToken ? createCheckoutrClient(settings.checkoutrToken, { signal }) : undefined
    );
    log.info('Every connected side answered', found);
    return found;
  },
});
