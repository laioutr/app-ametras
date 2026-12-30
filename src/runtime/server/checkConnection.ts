import type { CheckoutrClient } from './checkoutr/client';
import type { MoeveClient } from './moeve/client';
import type { ProductrClient } from './productr/client';

const SIGN_OF_LIFE = 'Laioutr';

/** Reads one thing of each side, of Checkoutr only where its token is set. Nothing is written. */
export async function checkConnection(moeve: MoeveClient, productr: ProductrClient, checkoutr?: CheckoutrClient) {
  if (!(await moeve.echoes(SIGN_OF_LIFE))) throw new Error('MÖVE did not answer what it was sent. Check its address.');
  await moeve.signIn();
  const sources = await productr.stockSources();
  if (checkoutr) await checkoutr.waitingOrders().next();
  return { stockSources: sources.length, checkoutr: checkoutr ? 'connected' : 'not set up' };
}
