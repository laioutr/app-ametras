import { defaultStoreKeyOf } from './config';
import {
  isListedHead,
  isListedPosition,
  newestFirst,
  orderBaseOf,
  orderIdOf,
  orderItemBaseOf,
  orderItemCostOf,
  orderItemIdOf,
  parseOrderId,
  parseOrderItemId,
} from './order';
import { mapWithConcurrency, MOEVE_CONCURRENCY } from './per-variant';
import { OrderNotFoundError } from '@laioutr-core/canonical-types/ecommerce';
import type { AmetrasConfig } from './config';
import type { AmetrasContext } from './customer-orders';
import type { OrderConfig, OrderPosition } from './order';
import type { SelectionOrder, SelectionOrderItem } from '../../shared/tokens/selection-order';
import type {
  InputConfirmationOfSampledSalesContract,
  InputDeletePositionOfSampledSalesContract,
  OutputFetchTenSampledSalesContracts002,
} from '../moeve';
import { AmetrasError, dateFromMoeve, moneyFromMoeve } from '../moeve';

export type SelectionOrderHead = OutputFetchTenSampledSalesContracts002;

const warn = (message: string) => console.warn(`[ametras] selection orders: ${message}`);

const messageOf = (error: unknown) => (error as Error)?.message ?? String(error);

const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

/** One position; throws on a position it cannot read, which the caller leaves out. */
const selectionOrderItemOf = (position: OrderPosition, orderId: string, config: OrderConfig): SelectionOrderItem => {
  const id = orderItemIdOf(orderId, position.positionNumber);
  const cost = orderItemCostOf(position, id, config);
  return defined({ id, ...orderItemBaseOf(position, config), single: cost?.single, total: cost?.total });
};

/** A selection order with the positions MÖVE answered; throws on a head it cannot read. Unreadable positions cost themselves. */
export const selectionOrderOf = (
  head: SelectionOrderHead,
  positions: readonly OrderPosition[] | undefined,
  config: OrderConfig
): SelectionOrder => {
  const id = orderIdOf(head);
  return defined({
    id,
    number: String(head.numberOfSalesContract),
    placedAt: orderBaseOf(head).placedAt,
    validUntil: dateFromMoeve(head.sampledOfferUntil),
    total: moneyFromMoeve(head.invoiceAmount, config),
    items: positions?.flatMap((position) => {
      try {
        return [selectionOrderItemOf(position, id, config)];
      } catch (error) {
        warn(`left out item "${orderItemIdOf(id, position.positionNumber)}": ${messageOf(error)}`);
        return [];
      }
    }),
  });
};

/**
 * The customer's selection orders by id. MÖVE lists them for the customer number, and the head carries no customer
 * number of its own, so being listed here is the proof of ownership every write checks first.
 */
const selectionOrderHeads = async (ametras: AmetrasContext) => {
  const numberOfCustomer = await ametras.customerNumber();
  const rows = await ametras.moeve.all('fetchTenSampledSalesContracts002', { numberOfCustomer });
  const heads = new Map<string, SelectionOrderHead>();
  for (const head of rows) {
    if (!isListedHead(head)) continue;
    const id = orderIdOf(head);
    if (!parseOrderId(id)) warn(`left out sampled sales contract "${id}", whose type and number make no order id.`);
    else if (!heads.has(id)) heads.set(id, head);
  }
  return { numberOfCustomer, heads };
};

const positionsOf = async (ametras: AmetrasContext, numberOfCustomer: number, head: SelectionOrderHead): Promise<OrderPosition[]> => {
  const rows = await ametras.moeve.all('fetchTenPositionsOfSalesContract002', {
    numberOfCustomer,
    typeOfSalesContract: head.typeOfSalesContract,
    numberOfSalesContract: head.numberOfSalesContract,
  });
  const positions = new Map<number, OrderPosition>();
  for (const position of rows) {
    if (!isListedPosition(position)) continue;
    if (positions.has(position.positionNumber)) {
      warn(`left out a second position "${orderItemIdOf(orderIdOf(head), position.positionNumber)}", whose number repeats.`);
    } else {
      positions.set(position.positionNumber, position);
    }
  }
  return [...positions.values()];
};

/** The positions, or none read when MÖVE does not answer them: that costs the selection its items, not its listing. */
const positionsOrNothing = async (ametras: AmetrasContext, numberOfCustomer: number, head: SelectionOrderHead) => {
  try {
    return await positionsOf(ametras, numberOfCustomer, head);
  } catch (error) {
    warn(`listed selection order "${orderIdOf(head)}" without its items: ${messageOf(error)}`);
    return undefined;
  }
};

/** The signed-in customer's selection orders, newest first, every page of them; an unreadable one is left out. */
export const selectionOrders = async (ametras: AmetrasContext): Promise<SelectionOrder[]> => {
  const { numberOfCustomer, heads } = await selectionOrderHeads(ametras);
  const orders = await mapWithConcurrency(newestFirst([...heads.values()]), MOEVE_CONCURRENCY, async (head) => {
    const positions = await positionsOrNothing(ametras, numberOfCustomer, head);
    try {
      return selectionOrderOf(head, positions, ametras.config);
    } catch (error) {
      warn(`left out selection order "${orderIdOf(head)}": ${messageOf(error)}`);
      return undefined;
    }
  });
  return orders.filter((order) => order !== undefined);
};

/** A selection is confirmed at the store it was made in; MÖVE requires a store, so one without falls back to the default. */
export const confirmationInputOf = (head: SelectionOrderHead, config: AmetrasConfig): InputConfirmationOfSampledSalesContract => ({
  typeOfSalesContract: head.typeOfSalesContract,
  numberOfSalesContract: head.numberOfSalesContract,
  storeKey: head.storeKey > 0 ? head.storeKey : defaultStoreKeyOf(config),
});

export const confirmSelectionOrder = async (ametras: AmetrasContext, orderId: string): Promise<{ orderId: string; confirmed: true }> => {
  const head = (await selectionOrderHeads(ametras)).heads.get(orderId);
  if (!head) throw new OrderNotFoundError(orderId);
  const operation = 'confirmationOfSampledSalesContract';
  const answer = (await ametras.moeve.call(operation, confirmationInputOf(head, ametras.config))).output[0];
  if (answer?.success?.trim().toUpperCase() === 'N') {
    throw new AmetrasError(operation, 0, [{ code: 0, message: `MÖVE answered ${operation} for "${orderId}" with Success N` }]);
  }
  return { orderId, confirmed: true };
};

/** MÖVE names the position to delete by its article and its unique position number, not by the position number shown. */
export const deletionInputOf = (
  head: SelectionOrderHead,
  position: Pick<OrderPosition, 'itemNumber' | 'itemVersion' | 'uniquePositionNumberOfSalesContract'>
): InputDeletePositionOfSampledSalesContract => ({
  typeOfSalesContract: head.typeOfSalesContract,
  numberOfSalesContract: head.numberOfSalesContract,
  itemNumber: position.itemNumber,
  itemVersion: position.itemVersion,
  uniquePositionNumberOfSalesContract: position.uniquePositionNumberOfSalesContract,
});

export const removeSelectionOrderPosition = async (
  ametras: AmetrasContext,
  orderItemId: string
): Promise<{ selectionOrder?: SelectionOrder }> => {
  const parsed = parseOrderItemId(orderItemId);
  if (!parsed) throw new OrderNotFoundError(orderItemId);
  const { numberOfCustomer, heads } = await selectionOrderHeads(ametras);
  const head = heads.get(parsed.orderId);
  if (!head) throw new OrderNotFoundError(parsed.orderId);
  const position = (await positionsOf(ametras, numberOfCustomer, head)).find((each) => each.positionNumber === parsed.positionNumber);
  if (!position) throw new OrderNotFoundError(orderItemId);

  // requestSolved is undocumented, so the selection as MÖVE lists it afterwards is the answer.
  await ametras.moeve.call('deletePositionOfSampledSalesContract', deletionInputOf(head, position));

  const after = (await selectionOrderHeads(ametras)).heads.get(parsed.orderId);
  if (!after) return {};
  const positions = await positionsOrNothing(ametras, numberOfCustomer, after);
  if (positions?.some((each) => each.positionNumber === parsed.positionNumber)) {
    warn(`MÖVE still lists item "${orderItemId}" after deleting it.`);
  }
  return { selectionOrder: selectionOrderOf(after, positions, ametras.config) };
};
