import { createHash } from 'node:crypto';
import { type ContractNumbers, contractNumbersOf, referenceOf } from './contractReference';
import { type ArticleStatus, statusByArticle } from './contractStatus';
import { compare, isOpen } from './fulfilments';
import type { CheckoutrClient, Order } from '../checkoutr/client';
import type { MoeveClient } from '../moeve/client';
import type { TaskLogger } from '@laioutr-core/core-types/tasks';
import { CheckoutrError } from '../checkoutr/checkoutrError';
import { CheckoutrRefusal } from '../checkoutr/checkoutrRefusal';
import { MoeveError } from '../moeve/moeveError';
import { MoeveRefusal } from '../moeve/moeveRefusal';
import { silenceWatch } from '../moeve/silence';
import { moeveTimeOf } from '../moeve/time';
import { nameSome } from '../nameSome';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = DAY_MS / 24;
/** Checkoutr finds orders by their last change alone, so an order nothing happens to is not followed for ever. */
const FOLLOWED_DAYS = 365;
/** How long before that its log says so. */
const WARNED_DAYS = 30;
/** The payment states in which Checkoutr takes a shipment. */
const SHIPPABLE: ReadonlySet<string | undefined> = new Set(['authorized', 'paid', 'partially_refunded']);
/** A session of its own for so many orders: an old one may end on the way. */
const ORDERS_PER_SESSION = 100;
/** So many orders a run surely gets through. */
const REACHED = 1000;
/** A run ends by itself before the task's hour is over, which would leave no word of what it did not reach. */
const BUDGET_MS = 50 * 60 * 1000;

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);

/** The moment since which an order must have changed to be followed. */
export const followedSince = (now: Date) => daysBefore(now, FOLLOWED_DAYS);

/** The same report again has the same key, so a lost answer makes no second one. */
const keyOf = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

interface Followed {
  order: Order;
  numbers: ContractNumbers;
}

/** The order's money is not taken yet: Checkoutr takes it with the shipment, and only as long as the authorisation lasts. */
const isUnpaid = ({ paymentState }: Order) => paymentState === 'authorized';
const isShippable = ({ paymentState }: Order) => SHIPPABLE.has(paymentState);

/** Whether MÖVE may still ship something Checkoutr has to hear of, or that nobody pays for any more. */
const isToFollow = (order: Order) => (isShippable(order) ? order.lines.some(isOpen) : order.lines.some((line) => line.fulfilled < line.quantity));

/** Those whose money waits first. Of more than one run gets through, each hour's begins at another place. */
function inTurn(followed: readonly Followed[], now: Date): Followed[] {
  const turned = (orders: readonly Followed[]) => {
    const start = orders.length > REACHED ? (Math.floor(now.getTime() / HOUR_MS) * REACHED) % orders.length : 0;
    return [...orders.slice(start), ...orders.slice(0, start)];
  };
  return [...turned(followed.filter(({ order }) => isUnpaid(order))), ...turned(followed.filter(({ order }) => !isUnpaid(order)))];
}

/** Why this one order cannot be followed; undefined for what is wrong with everything. */
function reasonOf(error: unknown): string | undefined {
  if (error instanceof MoeveError || error instanceof MoeveRefusal || error instanceof CheckoutrError) return error.message;
  // A field it always had is missing.
  if (error instanceof TypeError || error instanceof RangeError) return 'it cannot be read';
  return undefined;
}

/**
 * Takes what MÖVE shipped of the orders it was handed over into Checkoutr. MÖVE tells of no change by itself, so every order
 * still open is looked up; what Checkoutr holds already is left out, so a second run changes nothing. A cancellation is only
 * told of: written to Checkoutr it would give the buyer's money back at once. The run fails, once it is through, where money
 * is at stake and only a person can help.
 */
export async function syncOrderStatus(
  { moeve, checkoutr }: { moeve: MoeveClient; checkoutr: CheckoutrClient },
  log: TaskLogger,
  { decimalPoint, now = new Date(), budgetMs = BUDGET_MS }: { decimalPoint: boolean; now?: Date; budgetMs?: number }
) {
  const done = {
    followed: 0,
    fulfilments: 0,
    cancelledInMoeve: 0,
    cancelledInCheckoutr: 0,
    notCounted: 0,
    unknown: 0,
    unanswered: 0,
    refused: 0,
    unpaid: 0,
    notReached: 0,
  };
  const end = Date.now() + budgetMs;
  const report = nameSome(log);
  const today = moeveTimeOf(now).date;
  const lastMonth = daysBefore(now, FOLLOWED_DAYS - WARNED_DAYS);
  /** The orders with money at stake that wait for a person. */
  const urgent = new Set<string>();

  /** Not capped as the reports are: nobody would hear of the money of an order left out. */
  function alarm(order: Order, message: string, fields: Record<string, string> = {}) {
    urgent.add(order.orderId);
    log.error(message, { order: order.number, ...fields });
  }
  const tell = (order: Order, message: string, fields: Record<string, string> = {}) => report(message, { order: order.number, ...fields });
  /** What keeps a shipment from Checkoutr, and with it the money of an order that is not paid yet. */
  const withheld = (order: Order, message: string, fields: Record<string, string> = {}) => (isUnpaid(order) ? alarm : tell)(order, message, fields);

  async function follow({ order, numbers }: Followed) {
    const { orderId } = order;
    const articles = statusByArticle(await moeve.askAll('fetchTenPositionsOfSalesContract002', { ...numbers }), today, decimalPoint);
    if (!isShippable(order)) {
      const found = [...articles.values()];
      const sent = ({ shipped }: ArticleStatus) => shipped.reduce((sum, { units }) => sum + units, 0);
      const mayShip = (article: ArticleStatus) => article.isOpen || article.live > sent(article) + article.returned;
      if (found.some(mayShip)) {
        done.unpaid += 1;
        alarm(order, 'MÖVE still has units to ship of an order that is no longer paid. Cancel it in MÖVE, unless the money came another way', {
          paymentState: order.paymentState ?? '',
        });
      } else if (order.paymentState !== 'refunded' && found.some((article) => sent(article) > 0)) {
        // Told of alone: nothing a person does in MÖVE or Checkoutr would end the alarm.
        done.unpaid += 1;
        tell(order, 'MÖVE shipped an order that is not paid. See to its money', { paymentState: order.paymentState ?? '' });
      }
      return;
    }
    if (articles.size === 0) {
      done.unknown += 1;
      withheld(order, 'MÖVE has no positions of an order it was handed over. Look it up there', { reference: referenceOf(numbers) });
      return;
    }
    let current = order;
    let found = compare(current, articles);
    if (found.fulfilments.length > 0) {
      // The list was read a while ago, and somebody may have entered the shipment since.
      const read = await checkoutr.order(orderId);
      if (!read) return;
      current = read;
      found = compare(current, articles);
    }
    const before = current.lines.map(({ fulfilled }) => fulfilled);
    for (const fulfilment of found.fulfilments) {
      try {
        await checkoutr.fulfil(orderId, fulfilment, keyOf(orderId, before, fulfilment));
        done.fulfilments += 1;
      } catch (error) {
        if (!(error instanceof CheckoutrRefusal)) throw error;
        done.refused += 1;
        withheld(order, 'Checkoutr refused a shipment', { reason: error.reason });
      }
    }
    if (found.cancelledInMoeve > 0) {
      done.cancelledInMoeve += 1;
      tell(order, 'MÖVE cancelled units of an order. Nothing was given back: cancel them in Checkoutr', { units: String(found.cancelledInMoeve) });
    }
    if (found.cancelledInCheckoutr > 0) {
      done.cancelledInCheckoutr += 1;
      tell(order, 'MÖVE has more units of an order than Checkoutr, where some were cancelled. Take them out of MÖVE before they ship', {
        units: String(found.cancelledInCheckoutr),
      });
    }
    if (found.vague.length + found.missing.length > 0) done.notCounted += 1;
    if (found.vague.length > 0) {
      withheld(order, 'MÖVE does not say how many units of an article it shipped, so Checkoutr does not hear of the shipment. Tell the buyer, and capture there what is still to be paid', {
        articles: found.vague.join(', '),
      });
    }
    if (found.missing.length > 0) {
      withheld(order, 'MÖVE has no position with an article of the order, so Checkoutr does not hear of its shipment. Tell the buyer, and capture there what is still to be paid', {
        articles: found.missing.join(', '),
      });
    }
    if (Date.parse(order.updatedAt ?? '') < lastMonth.getTime()) {
      tell(
        order,
        'The payment and the state of an order have not changed for eleven months. After a year it is no longer followed, and Checkoutr does not hear of its shipment'
      );
    }
  }

  /** By their id: an order changed while the list is read comes a second time. */
  const byId = new Map<string, Followed>();
  for await (const orders of checkoutr.changedOrders(followedSince(now))) {
    for (const order of orders) {
      // Without contract numbers it never went to MÖVE.
      const numbers = contractNumbersOf(order.acknowledgement?.reference ?? '');
      if (!numbers) continue;
      byId.set(order.orderId, { order, numbers });
    }
  }
  const all = [...byId.values()];
  const followed = all.filter(({ order }) => isToFollow(order));
  /** How many orders name a sales contract, those that need no look any more too. */
  const named = new Map<string, number>();
  for (const { numbers } of all) named.set(referenceOf(numbers), (named.get(referenceOf(numbers)) ?? 0) + 1);

  const watch = silenceWatch();
  for (const [at, one] of inTurn(followed, now).entries()) {
    const { order } = one;
    if (Date.now() >= end) {
      done.notReached = followed.length - at;
      break;
    }
    if (at % ORDERS_PER_SESSION === 0) await moeve.signIn({ anew: true });
    done.followed += 1;
    const reference = referenceOf(one.numbers);
    if (named.get(reference)! > 1) {
      done.notCounted += 1;
      withheld(order, 'Several orders name the same sales contract, so its shipment cannot be told apart and Checkoutr does not hear of it. Tell the buyer, and capture there what is still to be paid', { reference });
      continue;
    }
    try {
      await follow(one);
      watch.answered();
    } catch (error) {
      const reason = reasonOf(error);
      if (reason === undefined) throw error;
      // One order must not keep back those behind it.
      done.unanswered += 1;
      if (error instanceof CheckoutrError) watch.failed(error, true);
      else watch.failed(error);
      withheld(order, 'The status of an order was not taken over. It is asked again at the next run', { reason });
    }
  }
  watch.end();
  // Failed on purpose, so that a person hears of it.
  if (urgent.size > 0 || done.notReached > 0) {
    throw new Error(
      `Orders with money at stake that wait for a person: ${urgent.size}; the log names them and what to do. Orders this run did not get to: ${done.notReached}.`
    );
  }
  return done;
}
