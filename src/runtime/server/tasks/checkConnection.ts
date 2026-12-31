import { z } from 'zod/v4';
import { useRuntimeConfig } from '#imports';
import { createArticleService } from '../articles/articleService';
import { articleAccessOf } from '../articles/articleSettings';
import { checkConnection } from '../checkConnection';
import { createCheckoutrClient } from '../checkoutr/client';
import { defineAmetras } from '../middleware/defineAmetras';
import { moeveAccessOf } from '../moeve/access';
import { createMoeveClient } from '../moeve/client';
import { orderCodesOf } from '../orders/orderCodes';
import { startOfOrders } from '../orders/startOfOrders';
import { readPriceLists } from '../prices/priceLists';
import { createProductrClient } from '../productr/client';
import { namedAttributesOf } from '../products/attributeSetting';
import { readFamily } from '../products/familyModel';
import { settingsOf } from '../settings';
import { checkSources, stockStoresOf } from '../stock/stockStores';

export default defineAmetras.task({
  name: 'check-connection',
  description:
    'Signs in at MÖVE and reads one thing of Productr and, where it is set up, of Checkoutr, and checks the settings of the orders, products and prices. Changes nothing.',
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
    const access = articleAccessOf(settings);
    if (access) {
      if (settings.productrFamily) namedAttributesOf(settings.moeveAttributes, await readFamily(productr, settings.productrFamily));
      await readPriceLists(productr, settings);
    }
    const found = await checkConnection(createMoeveClient(moeveAccessOf(settings), { signal }), productr, {
      ...(settings.checkoutrToken && { checkoutr: createCheckoutrClient(settings.checkoutrToken, { signal }) }),
      ...(access && { articles: createArticleService(access, { signal, log }) }),
    });
    log.info('Every connected side answered', found);
    return found;
  },
});
