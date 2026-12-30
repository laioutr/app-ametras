import { type ContractNumbers, contractNumbersOf, referenceOf } from './contractReference';
import { checkContract, type SalesContract, salesContractOf } from './salesContract';
import { Unsendable } from './unsendable';
import type { CheckoutrClient, Order } from '../checkoutr/client';
import type { MoeveClient } from '../moeve/client';
import type { OrderCodes } from './orderCodes';
import type { TaskLogger } from '@laioutr-core/core-types/tasks';
import { CheckoutrError } from '../checkoutr/checkoutrError';
import { CheckoutrRefusal } from '../checkoutr/checkoutrRefusal';
import { MoeveError } from '../moeve/moeveError';
import { nameSome } from '../nameSome';

/** What an order is acknowledged with that MÖVE never gets. */
const BEFORE_START = 'before MÖVE';
const BY_HAND = 'handled by hand';
const SHIPPED_ELSEWHERE = 'shipped without MÖVE';
/** Once so many orders wait for a person no further one is begun: they speak for a wrong setting. */
const MAX_STUCK = 3;
/** How long an order may stay unsent before the run fails over it. */
const UNSENT_MS = 24 * 60 * 60 * 1000;

/** A project's own change of an order before it goes to MÖVE. */
export type MapOrder = (context: { order: Order; contract: SalesContract }) => void | Promise<void>;

interface HandOverOptions {
  from: Date;
  codes: OrderCodes;
  now?: Date;
  /** Orders a person saw to in MÖVE, by their number: the reference of the sales contract, or nothing where it has none to follow. */
  inMoeve?: ReadonlyMap<string, string>;
  mapOrder?: MapOrder;
}

/** Why this one order cannot go; undefined for what keeps every other one back too. */
function reasonOf(error: unknown): string | undefined {
  if (error instanceof CheckoutrRefusal) return error.reason;
  if (error instanceof Unsendable) return error.message;
  // A field it always had is missing. Not the message: it may name the buyer.
  if (error instanceof TypeError || error instanceof RangeError) return 'it cannot be read';
  return undefined;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'unknown');

const isShipped = ({ lines }: Order) => lines.every(({ quantity, cancelled, fulfilled }) => fulfilled + cancelled >= quantity);

/**
 * Hands Checkoutr's paid orders over to MÖVE, one at a time. MÖVE can neither take an order back nor tell a second one from
 * the first, so none is ever begun twice: an order is held in Checkoutr before the first write and acknowledged after the
 * last. One held and not acknowledged was begun by a run that broke off, and waits for a person who looks it up in MÖVE.
 * No input has it sent again: a run started twice with the same input would write it twice.
 */
export async function handOverOrders(
  { moeve, checkoutr }: { moeve: MoeveClient; checkoutr: CheckoutrClient },
  log: TaskLogger,
  { from, codes, now = new Date(), inMoeve = new Map(), mapOrder }: HandOverOptions
) {
  const done = { handedOver: 0, stuck: 0, notSent: 0, beforeStart: 0, shippedElsewhere: 0, handledByHand: 0 };
  const report = nameSome(log);
  /** Not capped as the reports are: each names an order only a person can bring to its end. */
  const stuck = (message: string, fields: Record<string, string>) => {
    done.stuck += 1;
    log.error(message, fields);
  };

  async function mapped(order: Order): Promise<SalesContract> {
    const contract = salesContractOf(order, codes, now);
    try {
      await mapOrder?.({ order, contract });
    } catch (error) {
      // Not its message: it may name the buyer.
      throw new Unsendable(`the project's own mapping failed: ${error instanceof Error ? error.name : 'unknown'}`);
    }
    checkContract(contract, codes);
    return contract;
  }

  /** From the first write on, whatever goes wrong leaves the order for a person. */
  async function begin(contract: SalesContract): Promise<ContractNumbers> {
    const [customer] = await moeve.ask('createCustomer', contract.customer);
    const numberOfCustomer = customer?.numberOfCustomer;
    if (!numberOfCustomer) throw new MoeveError('MÖVE made a customer without a number.');
    const [head] = await moeve.ask('createSalesContractHeadExt01002', { ...contract.head, numberOfCustomer });
    const { numberOfSalesContract, typeOfSalesContract } = head ?? {};
    if (!numberOfSalesContract || typeOfSalesContract === undefined) throw new MoeveError('MÖVE made a sales contract without a number.');
    return { numberOfSalesContract, typeOfSalesContract, numberOfCustomer };
  }

  /** The steps after the sales contract has its number, each named for the person who has to complete it. */
  async function complete({ deliveryAddress, positions, payment }: SalesContract, numbers: ContractNumbers) {
    const { numberOfCustomer, ...ofContract } = numbers;
    let step = 'the delivery address';
    try {
      if (deliveryAddress) {
        const [answer] = await moeve.ask('createAddressOfDelivery', { ...deliveryAddress, ...ofContract });
        if (answer?.success?.trim().toUpperCase() === 'N') throw new MoeveError('MÖVE did not take the delivery address.');
      }
      for (const [at, position] of positions.entries()) {
        step = `position ${position.positionNumber}`;
        const isLast = at === positions.length - 1;
        await moeve.ask('createSalesContractPositionExt01', { ...position, ...numbers }, { isLast });
      }
      step = 'the payment';
      const { numberOfSalesContract } = numbers;
      await moeve.ask('setMeansOfPayment', { ...payment, numberOfCustomer, numberOfSalesContract });
      step = 'the final check';
      await moeve.ask('checkSalesContractHead', ofContract);
      return undefined;
    } catch (error) {
      return { step, reason: messageOf(error) };
    }
  }

  async function handOver(waiting: Order) {
    const { orderId, number } = waiting;
    if (waiting.email === undefined && !waiting.personErased) {
      throw new CheckoutrError("The Checkoutr token may not read the buyer's data: it lacks the scope orders.pii:read.");
    }
    if (done.stuck >= MAX_STUCK) return;
    // Read alone, it names its payments and refunds too. Before it is held: a held order can no longer be cancelled by the buyer.
    const before = await checkoutr.order(orderId);
    if (!before) throw new Unsendable('Checkoutr no longer hands it out');
    await mapped(before);
    // Nothing is held while MÖVE does not answer. A session of its own: an old one may end between two writes.
    await moeve.signIn({ anew: true });
    if (!(await checkoutr.hold(orderId))) throw new Unsendable('it was cancelled or given back meanwhile');
    let contract: SalesContract | undefined;
    let isGone = false;
    try {
      // Units may have been cancelled or shipped until it was held.
      const order = await checkoutr.order(orderId);
      if (!order) throw new Unsendable('Checkoutr no longer hands it out');
      isGone = isShipped(order);
      if (!isGone) contract = await mapped(order);
    } catch (error) {
      stuck(
        'An order was held and then not sent: MÖVE holds nothing of it. Look at it in Checkoutr: unless it was cancelled, given back or shipped, enter it in MÖVE; then run this task once with inMoeve',
        {
          order: number,
          reason: reasonOf(error) ?? messageOf(error),
        }
      );
      return;
    }
    if (isGone || !contract) {
      try {
        await checkoutr.acknowledge(orderId, SHIPPED_ELSEWHERE);
        done.shippedElsewhere += 1;
      } catch (error) {
        stuck(
          'An order was shipped without MÖVE, and Checkoutr did not take that. Do not enter it in MÖVE; run this task once with inMoeve and its number alone',
          {
            order: number,
            reason: messageOf(error),
          }
        );
      }
      return;
    }
    let numbers: ContractNumbers;
    try {
      numbers = await begin(contract);
    } catch (error) {
      stuck('An order broke off before MÖVE gave it a number. Whether MÖVE holds it, only a look there tells', {
        order: number,
        reason: messageOf(error),
      });
      return;
    }
    const reference = referenceOf(numbers);
    // Written down at once: a run that dies from here on leaves nothing else that names it.
    log.info('MÖVE numbered an order', { order: number, reference });
    const missing = await complete(contract, numbers);
    if (missing) {
      stuck(
        'A sales contract is not complete. Complete it in MÖVE from this step on, then run this task once with inMoeve and its reference',
        {
          order: number,
          reference,
          ...missing,
        }
      );
      return;
    }
    try {
      await checkoutr.acknowledge(orderId, reference);
      done.handedOver += 1;
    } catch (error) {
      stuck('MÖVE holds an order Checkoutr did not take the acknowledgement of. Run this task once with inMoeve and its reference', {
        order: number,
        reference,
        reason: messageOf(error),
      });
    }
  }

  const notFound = new Set(inMoeve.keys());
  const references = [...inMoeve.values()].filter(Boolean);
  let late = 0;
  for await (const orders of checkoutr.waitingOrders()) {
    for (const order of orders) {
      const { orderId, number } = order;
      const reference = inMoeve.get(number);
      notFound.delete(number);
      try {
        if (reference !== undefined) {
          if (reference && !contractNumbersOf(reference)) {
            throw new Unsendable('inMoeve gives it a reference that is none. Write it as 1001=contract-type-customer');
          }
          if (reference && references.indexOf(reference) !== references.lastIndexOf(reference)) {
            throw new Unsendable('inMoeve gives its reference to another order too');
          }
          await checkoutr.acknowledge(orderId, reference || BY_HAND);
          done.handledByHand += 1;
          // Each by name: a mistyped number takes a paid order off the list for good.
          log.info('An order was marked as done in MÖVE by hand', { order: number, reference: reference || BY_HAND });
          continue;
        }
        const heldAt = await checkoutr.heldAt(orderId);
        // A moment that cannot be read counts: better a look too many than an order written twice.
        if (heldAt !== undefined && !(heldAt < from.getTime())) {
          // Before anything else is asked of it: whatever became of the order since, MÖVE may hold a part of it.
          stuck(
            'An order was begun before and did not get through. Look it up in MÖVE by the buyer; the log of that run names its reference if MÖVE gave one. Complete it or enter it there, then run this task once with inMoeve, within 48 hours of its beginning',
            { order: number }
          );
        } else if (Date.parse(order.placedAt) < from.getTime()) {
          await checkoutr.acknowledge(orderId, BEFORE_START);
          // Another system's, or one of this app that broke off before the start was moved on.
          if (heldAt !== undefined) {
            log.warn('An order from before the start had been begun by a system and is marked as done. If it was this app, look it up in MÖVE', {
              order: number,
            });
          }
          done.beforeStart += 1;
        } else if (isShipped(order)) {
          await checkoutr.acknowledge(orderId, SHIPPED_ELSEWHERE);
          done.shippedElsewhere += 1;
        } else {
          await handOver(order);
        }
      } catch (error) {
        const reason = reasonOf(error);
        if (reason === undefined) throw error;
        done.notSent += 1;
        if (!(now.getTime() - Date.parse(order.placedAt) <= UNSENT_MS)) late += 1;
        report('An order was not sent to MÖVE. It is tried again at every run; one entered there by hand is marked with inMoeve', {
          order: number,
          reason,
        });
      }
    }
  }
  for (const number of notFound) report('No waiting order has a number that was typed in', { order: number });
  // Failed on purpose, so that a person hears of it.
  if (done.stuck > 0 || late > 0) {
    const stopped = done.stuck >= MAX_STUCK ? ' No further order is begun until they are cleared up.' : '';
    throw new Error(
      `Orders that wait for a person: ${done.stuck} begun and not through, ${late} not sent for over a day. The log names them and what to do.${stopped}`
    );
  }
  return done;
}
