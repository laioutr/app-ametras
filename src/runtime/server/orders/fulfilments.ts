import { articleOf } from './article';
import { keyOfArticle } from './contractStatus';
import type { Fulfilment, LineQuantity, Order, OrderLine } from '../checkoutr/client';
import type { ArticleStatus, Parcel } from './contractStatus';

/** What Checkoutr takes of tracking numbers. */
const TRACKING_CHARS = 128;
const TRACKING_MAX = 10;

export const isOpen = ({ quantity, fulfilled, cancelled }: OrderLine) => fulfilled + cancelled < quantity;

const sumOf = <T>(items: readonly T[], of: (item: T) => number) => items.reduce((sum, item) => sum + of(item), 0);

export interface Comparison {
  /** What MÖVE shipped and Checkoutr does not know yet, a report for each set of tracking numbers. */
  fulfilments: Fulfilment[];
  /** Units MÖVE cancelled and Checkoutr still has to ship. */
  cancelledInMoeve: number;
  /** Units MÖVE still has and Checkoutr cancelled. */
  cancelledInCheckoutr: number;
  /** Articles MÖVE has no countable word on, by what is wrong. */
  missing: string[];
  vague: string[];
}

/** An order as Checkoutr has it beside its sales contract in MÖVE. */
export function compare(order: Order, articles: ReadonlyMap<string, ArticleStatus>): Comparison {
  const found: Comparison = { fulfilments: [], cancelledInMoeve: 0, cancelledInCheckoutr: 0, missing: [], vague: [] };
  const known = new Set(order.reports.flatMap(({ tracking }) => tracking));
  /** Units reported before come first: under a number Checkoutr knows, then without one, as a number may have come later. */
  const rank = ({ tracking }: Parcel) => {
    if (tracking.some((number) => known.has(number))) return 0;
    return tracking.length === 0 ? 1 : 2;
  };

  const byArticle = new Map<string, OrderLine[]>();
  for (const line of order.lines) {
    const article = articleOf(line.sku ?? '');
    const key = article ? keyOfArticle(article) : '';
    byArticle.set(key, [...(byArticle.get(key) ?? []), line]);
  }
  const reports = new Map<string, { lines: LineQuantity[]; tracking: string[] }>();
  for (const [key, lines] of byArticle) {
    if (!lines.some(isOpen)) continue;
    const sku = lines[0]!.sku ?? '';
    const article = articles.get(key);
    if (!article) {
      found.missing.push(...new Set(lines.map((line) => line.sku || 'without a SKU')));
      continue;
    }
    let reported = sumOf(lines, ({ fulfilled }) => fulfilled);
    // Goods that came back before Checkoutr heard of them: whether they count as shipped is for a person to say.
    const isUntold = article.returned > 0 && article.returned + sumOf(article.shipped, ({ units }) => units) > reported;
    if (article.isVague || isUntold) found.vague.push(sku);
    else {
      const surplus = article.live - sumOf(lines, ({ quantity, cancelled }) => quantity - cancelled);
      if (surplus > 0) found.cancelledInCheckoutr += surplus;
      else found.cancelledInMoeve += Math.min(article.cancelled, -surplus);
    }
    const room = lines.map(({ lineId, quantity, fulfilled, cancelled }) => ({ lineId, units: quantity - fulfilled - cancelled }));
    for (const { units, tracking } of [...article.shipped].sort((one, other) => rank(one) - rank(other))) {
      const before = Math.min(reported, units);
      reported -= before;
      let left = units - before;
      for (const line of room) {
        const quantity = Math.min(left, line.units);
        if (quantity <= 0) continue;
        left -= quantity;
        line.units -= quantity;
        const parcel = JSON.stringify(tracking);
        const report = reports.get(parcel) ?? { lines: [], tracking };
        reports.set(parcel, report);
        const same = report.lines.find(({ lineId }) => lineId === line.lineId);
        if (same) same.quantity += quantity;
        else report.lines.push({ lineId: line.lineId, quantity });
      }
    }
  }
  for (const { lines, tracking } of reports.values()) {
    const taken = tracking.filter((number) => number.length <= TRACKING_CHARS).slice(0, TRACKING_MAX);
    found.fulfilments.push({ lines, ...(taken.length > 0 && { tracking: taken }) });
  }
  return found;
}
