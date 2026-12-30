import { digitsOf } from './moeveAmount';
import type { OutputOf } from '../moeve/operations';
import type { Article } from './article';

type Position = OutputOf<'fetchTenPositionsOfSalesContract002'>;

/** MÖVE's states of a position. Any other is still on its way. */
const DELIVERED: ReadonlySet<number> = new Set([8, 10]);
const PARTLY_SHIPPED = 9;
const CANCELLED = 20;

export interface Parcel {
  units: number;
  tracking: string[];
}

/** How far MÖVE is with one article of a sales contract. */
export interface ArticleStatus {
  shipped: Parcel[];
  /** Units that left and came back. */
  returned: number;
  cancelled: number;
  /** Units MÖVE has not cancelled, shipped or not. */
  live: number;
  /** MÖVE says something of it that cannot be counted. */
  isVague: boolean;
  /** What cannot be counted is not cancelled, so it may still ship. */
  isOpen: boolean;
}

export const keyOfArticle = ({ itemNumber, itemVersion }: Article) => `${itemNumber}-${itemVersion}`;

const trackingOf = ({ outputStruct = [] }: Position) => [
  ...new Set(
    outputStruct
      .flatMap(({ trackingNumber1, trackingNumber2 }) => [trackingNumber1, trackingNumber2])
      .map((number) => number?.trim() ?? '')
      .filter(Boolean)
  ),
];

/**
 * The positions of a sales contract by their article, not by their number: a contract entered by hand numbers them its own
 * way. `today` is written as MÖVE writes a day. Empty where MÖVE has no such contract.
 */
export function statusByArticle(positions: readonly Position[], today: number, decimalPoint: boolean): Map<string, ArticleStatus> {
  const articles = new Map<string, ArticleStatus>();
  const seen = new Set<number | undefined>();
  for (const position of positions) {
    const { itemNumber, itemVersion = 0, positionNumber, componentNumber = 0, dateOfDispatch = 0, dateOfGoodsReturnedFromCustomer = 0 } = position;
    // MÖVE fills up a part of ten with empty rows. A component belongs to its set, which has a position of its own.
    if (!itemNumber || componentNumber > 0) continue;
    const key = keyOfArticle({ itemNumber, itemVersion });
    const article = articles.get(key) ?? { shipped: [], returned: 0, cancelled: 0, live: 0, isVague: false, isOpen: false };
    articles.set(key, article);
    // As a number: it may be written 020.
    const status = Number(position.status);
    const units = digitsOf(position.quantity?.trim(), decimalPoint) / 100;
    if (seen.has(positionNumber) || !Number.isSafeInteger(units) || units <= 0) {
      article.isVague = true;
      article.isOpen ||= status !== CANCELLED;
      continue;
    }
    seen.add(positionNumber);
    if (status === CANCELLED) {
      article.cancelled += units;
      continue;
    }
    article.live += units;
    if (status === PARTLY_SHIPPED) {
      article.isVague = true;
      article.isOpen = true;
    } else if (dateOfGoodsReturnedFromCustomer > 0) article.returned += units;
    // Until its day is over a dispatch may still be a plan, and a shipment reported takes the buyer's money.
    else if (DELIVERED.has(status) || (dateOfDispatch > 0 && dateOfDispatch < today)) {
      article.shipped.push({ units, tracking: trackingOf(position) });
    }
  }
  return articles;
}
