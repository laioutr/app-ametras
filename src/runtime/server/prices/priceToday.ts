import { type Node, nodeOf, textOf } from '../moeve/envelope';
import { dayAfter, startOfDay } from '../moeve/time';

/** What an article costs on a day, as MÖVE writes amounts; undefined where it names none. */
export interface PriceToday {
  regular?: string;
  recommended?: string;
  /** What it costs while it is advertised, and until when; without an end until MÖVE says so. */
  sale?: { amount: string; validTo: string | null };
  /** Whether another period that has not ended names other prices for the day. */
  isDisputed?: boolean;
  /** Whether a period begins or ends on what is no day, so that nothing can be said of the price. */
  isUnreadable?: boolean;
}

interface Period {
  from: string;
  to: string;
  base: Node;
  advertised?: Node;
}

/** The day of a date, which may name a time zone. */
const dayIn = (value: unknown) => textOf(value).trim().slice(0, 10);
const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).toJSON()?.startsWith(day) === true;
/** The last day a calendar has stands for no end. */
const endIn = (value: unknown) => dayIn(value).replace(/^9999-.*/, '');

/** An amount of 0 is a price nobody filled in. */
function amountOf(price: Node | undefined, field: string): string | undefined {
  const amount = textOf(price?.[field]).trim();
  return amount === '' || Number(amount) === 0 ? undefined : amount;
}

/**
 * The prices of a day out of the periods MÖVE lists. A period without an end goes on until another begins, so of several
 * the one that began last holds. Without one for the day there is no price.
 */
export function priceOn(day: string, periods: readonly Node[]): PriceToday {
  const read = periods.flatMap((period): Period[] => {
    const { from, to } = nodeOf(period.timescope) ?? {};
    const base = nodeOf(period.basePrice);
    if (!base) return [];
    return [{ from: dayIn(from), to: endIn(to), base, advertised: nodeOf(period.advertisingPrice) }];
  });
  // One that is over says nothing of today, however it is written.
  const open = read.filter(({ to }) => !isDay(to) || to >= day);
  if (open.some(({ from, to }) => !isDay(from) || (to !== '' && !isDay(to)))) return { isUnreadable: true };
  const [current, ...others] = open
    .filter(({ from }) => from <= day)
    .sort((one, other) => other.from.localeCompare(one.from) || Number(other.to !== '') - Number(one.to !== ''));
  if (!current) return {};
  const amountsOf = ({ base, advertised }: Period) => [
    amountOf(base, 'salesPrice'),
    amountOf(base, 'recommendedRetailPrice'),
    amountOf(advertised, 'salesPrice'),
  ];
  const amount = amountOf(current.advertised, 'salesPrice');
  const ends = [
    ...(current.to === '' ? [] : [dayAfter(current.to)]),
    ...open.filter(({ from }) => from > day).map(({ from }) => from),
  ].sort();
  return {
    isDisputed: others.some((other) => other.to !== '' && String(amountsOf(other)) !== String(amountsOf(current))),
    regular: amountOf(current.base, 'salesPrice'),
    recommended: amountOf(current.base, 'recommendedRetailPrice'),
    ...(amount && { sale: { amount, validTo: ends[0] === undefined ? null : startOfDay(ends[0]).toISOString() } }),
  };
}
