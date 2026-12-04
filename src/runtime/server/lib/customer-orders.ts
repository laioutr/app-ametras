import { isKitchenOrder, isListedHead, isListedPosition, orderIdOf, orderItemIdOf, parseOrderId, parseOrderItemId } from './order';
import { mapWithConcurrency, MOEVE_CONCURRENCY } from './per-variant';
import { OrderNotFoundError } from '@laioutr-core/canonical-types/ecommerce';
import type { ametrasRequestContext } from './context';
import type { OrderHead, OrderPosition } from './order';

export type AmetrasContext = ReturnType<typeof ametrasRequestContext>['ametras'];

const warn = (message: string) => console.warn(`[ametras] orders: ${message}`);

const messageOf = (error: unknown) => (error as Error)?.message ?? String(error);

// The query, resolvers and links of one request share its context, so each reads MÖVE once per request.
const ordersByRequest = new WeakMap<AmetrasContext, Promise<Map<string, OrderHead>>>();
const positionsByRequest = new WeakMap<AmetrasContext, Map<string, Promise<OrderPosition[]>>>();

const readOwnedOrders = async (ametras: AmetrasContext): Promise<Map<string, OrderHead>> => {
  const numberOfCustomer = await ametras.customerNumber();
  const rows = await ametras.moeve.all('fetchTenSalesContracts', { numberOfCustomer });
  const orders = new Map<string, OrderHead>();
  for (const head of rows) {
    if (!isListedHead(head)) continue;
    const id = orderIdOf(head);
    if (!parseOrderId(id)) warn(`left out sales contract "${id}", whose type and number make no order id.`);
    else if (!orders.has(id)) orders.set(id, head);
  }
  return orders;
};

/**
 * The signed-in customer's orders by id, as MÖVE lists them for the customer number. The list is the proof of
 * ownership: MÖVE's head carries no customer number, so an order is the customer's only if it is listed here.
 */
export const ownedOrders = (ametras: AmetrasContext): Promise<Map<string, OrderHead>> => {
  let orders = ordersByRequest.get(ametras);
  if (!orders) {
    orders = readOwnedOrders(ametras);
    ordersByRequest.set(ametras, orders);
  }
  return orders;
};

/** The head of one of the customer's orders; any other id, malformed or someone else's, is not found. */
export const ownedOrder = async (ametras: AmetrasContext, orderId: string): Promise<OrderHead> => {
  const head = (await ownedOrders(ametras)).get(orderId);
  if (!head) throw new OrderNotFoundError(orderId);
  return head;
};

const readPositions = async (ametras: AmetrasContext, orderId: string): Promise<OrderPosition[]> => {
  const head = await ownedOrder(ametras, orderId);
  if (isKitchenOrder(head)) return [];
  const rows = await ametras.moeve.all('fetchTenPositionsOfSalesContract002', {
    numberOfCustomer: await ametras.customerNumber(),
    typeOfSalesContract: head.typeOfSalesContract,
    numberOfSalesContract: head.numberOfSalesContract,
  });
  const positions = new Map<number, OrderPosition>();
  for (const position of rows) {
    if (!isListedPosition(position)) continue;
    if (positions.has(position.positionNumber)) {
      warn(`left out a second position of order item "${orderItemIdOf(orderId, position.positionNumber)}", whose number repeats.`);
    } else {
      positions.set(position.positionNumber, position);
    }
  }
  return [...positions.values()];
};

/** The positions of one of the customer's orders; none for a kitchen order. */
export const orderPositions = (ametras: AmetrasContext, orderId: string): Promise<OrderPosition[]> => {
  let byOrder = positionsByRequest.get(ametras);
  if (!byOrder) {
    byOrder = new Map();
    positionsByRequest.set(ametras, byOrder);
  }
  let positions = byOrder.get(orderId);
  if (!positions) {
    positions = readPositions(ametras, orderId);
    byOrder.set(orderId, positions);
  }
  return positions;
};

export interface OwnedOrderItem {
  id: string;
  orderId: string;
  head: OrderHead;
  position: OrderPosition;
  /** Every position of the order, which scheduling needs to see the positions that ship together. */
  positions: OrderPosition[];
}

/**
 * The customer's order items behind `itemIds`. An id of another customer's order, or one that names no order item,
 * fails the request; an order whose positions MÖVE does not answer costs only its own items.
 */
export const ownedOrderItems = async (
  ametras: AmetrasContext,
  itemIds: readonly string[]
): Promise<{ items: OwnedOrderItem[]; notFound: string[] }> => {
  const orders = await ownedOrders(ametras);
  const wanted = itemIds.map((id) => {
    const parsed = parseOrderItemId(id);
    const head = parsed && orders.get(parsed.orderId);
    if (!parsed || !head) throw new OrderNotFoundError(parsed?.orderId ?? id);
    return { id, ...parsed, head };
  });

  const positionsByOrder = new Map<string, OrderPosition[]>();
  await mapWithConcurrency([...new Set(wanted.map((item) => item.orderId))], MOEVE_CONCURRENCY, async (orderId) => {
    try {
      positionsByOrder.set(orderId, await orderPositions(ametras, orderId));
    } catch (error) {
      warn(`left out the items of order "${orderId}": ${messageOf(error)}`);
    }
  });

  const items: OwnedOrderItem[] = [];
  const notFound: string[] = [];
  for (const { id, orderId, positionNumber, head } of wanted) {
    const positions = positionsByOrder.get(orderId);
    if (!positions) continue;
    const position = positions.find((each) => each.positionNumber === positionNumber);
    if (position) items.push({ id, orderId, head, position, positions });
    else notFound.push(id);
  }
  return { items, notFound };
};
