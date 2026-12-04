import { parseVariantId } from './variant-id';

/** MÖVE calls one handler keeps in flight. `fetchItem` and the other per-article operations take one variant each. */
export const MOEVE_CONCURRENCY = 5;

export const mapWithConcurrency = async <I, O>(items: readonly I[], limit: number, run: (item: I) => Promise<O>): Promise<O[]> => {
  const results = Array.from<O>({ length: items.length });
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

export interface MoeveArticle {
  variantId: string;
  itemNumber: number;
  itemVersion: number;
}

const EXAMPLE_IDS = 3;

/**
 * The MÖVE article of each variant id. The other ids share one warning per call, since a catalogue keyed by another
 * system's ids would otherwise log a line for every variant on every request.
 */
export const articlesOf = (label: string, variantIds: readonly string[]): MoeveArticle[] => {
  const articles: MoeveArticle[] = [];
  const foreign: string[] = [];
  for (const variantId of variantIds) {
    const article = parseVariantId(variantId);
    if (article) articles.push({ variantId, ...article });
    else foreign.push(variantId);
  }
  if (foreign.length) {
    const examples = foreign
      .slice(0, EXAMPLE_IDS)
      .map((id) => `"${id}"`)
      .join(', ');
    console.warn(
      foreign.length === 1 ?
        `[ametras] ${label}: left out variant ${examples}, whose id is no MÖVE article id (NNNNNNN-NN).`
      : `[ametras] ${label}: left out ${foreign.length} variants whose ids are no MÖVE article ids (NNNNNNN-NN), such as ${examples}.`
    );
  }
  return articles;
};

/**
 * Runs `run` for the MÖVE article of each variant. A variant whose id is no article id, or whose call fails, is left
 * out with a warning, so one bad variant costs only itself; `undefined` leaves a variant out quietly.
 */
export const resolvePerVariant = async <T>(
  label: string,
  variantIds: readonly string[],
  run: (article: MoeveArticle) => Promise<T | undefined>
): Promise<Map<string, T>> => {
  const resolved = new Map<string, T>();
  await mapWithConcurrency(articlesOf(label, variantIds), MOEVE_CONCURRENCY, async (article) => {
    try {
      const value = await run(article);
      if (value !== undefined) resolved.set(article.variantId, value);
    } catch (error) {
      console.warn(`[ametras] ${label}: left out variant "${article.variantId}": ${(error as Error)?.message ?? String(error)}`);
    }
  });
  return resolved;
};
