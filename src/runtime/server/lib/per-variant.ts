import { parseVariantId } from './variant-id';

/** MÖVE has no call for several articles at once, so a page of variants becomes one call each, this many at a time. */
export const VARIANT_CONCURRENCY = 5;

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
  await mapWithConcurrency(variantIds, VARIANT_CONCURRENCY, async (variantId) => {
    const article = parseVariantId(variantId);
    if (!article) {
      console.warn(`[ametras] ${label}: left out variant "${variantId}", whose id is no MÖVE article id (NNNNNNN-NN).`);
      return;
    }
    try {
      const value = await run({ variantId, ...article });
      if (value !== undefined) resolved.set(variantId, value);
    } catch (error) {
      console.warn(`[ametras] ${label}: left out variant "${variantId}": ${(error as Error)?.message ?? String(error)}`);
    }
  });
  return resolved;
};
