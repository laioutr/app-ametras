import { baseDataOf } from './articles/baseData';
import { followedSince } from './orders/syncOrderStatus';
import type { ArticleService } from './articles/articleService';
import type { CheckoutrClient } from './checkoutr/client';
import type { MoeveClient } from './moeve/client';
import type { ProductrClient } from './productr/client';

const SIGN_OF_LIFE = 'Laioutr';

/** Reads one thing of each side, of Checkoutr and the article service only where the settings name them. Nothing is written. */
export async function checkConnection(
  moeve: MoeveClient,
  productr: ProductrClient,
  { checkoutr, articles }: { checkoutr?: CheckoutrClient; articles?: ArticleService } = {}
) {
  if (!(await moeve.echoes(SIGN_OF_LIFE))) throw new Error('MÖVE did not answer what it was sent. Check its address.');
  await moeve.signIn();
  const sources = await productr.stockSources();
  if (checkoutr) {
    await checkoutr.waitingOrders().next();
    // As far back as orders are followed at most: a token that reaches less would fail only months from now.
    await checkoutr.changedOrders(followedSince(new Date())).next();
  }
  const categories = articles && baseDataOf(await articles.baseData()).hierarchies.length;
  // Since ever: whether MÖVE answers for a time without changes is not known.
  if (articles) await articles.articles(new Date(0)).next();
  return {
    categoryTrees: categories ?? 'not set up',
    stockSources: sources.length,
    checkoutr: checkoutr ? 'connected' : 'not set up',
  };
}
