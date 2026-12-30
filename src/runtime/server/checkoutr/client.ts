import { CheckoutrError } from './checkoutrError';
import { CheckoutrRefusal } from './checkoutrRefusal';
import { type ApiAnswer, apiCaller, type ApiOptions, fieldsOf } from '../laioutrApi';

/** The API of Checkoutr for a merchant's process systems. */
export const CHECKOUTR_URL = 'https://api.laioutr.cloud/checkoutr/v1/process';

/** An amount in minor units. */
export interface Money {
  amount: number;
  currency: string;
}

export interface OrderTax {
  rateBasisPoints: number;
  amount: Money;
  /** `regular` and `oss` are taxed; under any other the buyer pays no tax. */
  regime: string;
  /** Under reverse charge: the tax the price held, which the buyer did not pay. */
  relieved?: Money;
}

export interface OrderLine {
  lineId: string;
  productId: string;
  variantId: string;
  sku: string | null;
  title: string;
  quantity: number;
  lineValue: Money;
  valueAfterDiscounts?: Money;
  taxes?: OrderTax[];
  fulfilled: number;
  cancelled: number;
}

export interface OrderAddress {
  country: string;
  firstName?: string;
  lastName?: string;
  company?: string;
  address1?: string;
  address2?: string;
  postalCode?: string;
  city?: string;
  provinceCode?: string;
}

/** An order as Checkoutr hands it over. */
export interface Order {
  orderId: string;
  number: string;
  placedAt: string;
  currency: string;
  market: { localeChain?: string[] };
  pricesIncludeTax: boolean;
  totals: { total: Money };
  lines: OrderLine[];
  shipping: {
    groups: { deliveryAddress?: object; method: { id: string; name: string }; cost?: Money; charged?: Money; taxes?: OrderTax[] }[];
  } | null;
  paymentMethod: { app: string; method: string } | null;
  /** Only for a token that may read the buyer's data, and never once it was erased. */
  email?: string;
  shippingAddress: OrderAddress;
  billingAddress: OrderAddress;
  personErased?: object;
  reports: { kind: string; tracking: string[] }[];
  /** Only with one order read alone. */
  payments?: { providerReference: string | null }[];
  /** Only with one order read alone. */
  refunds?: { amount: Money; state: string }[];
  /** This app's own; null while it has not acknowledged the order. Not among the waiting orders. */
  acknowledgement?: { reference: string } | null;
  /** What became of its payment, whatever was shipped. */
  paymentState?: string;
  /** Only with the orders by their last change. */
  updatedAt?: string;
}

export interface LineQuantity {
  lineId: string;
  quantity: number;
}

export interface Fulfilment {
  lines: LineQuantity[];
  carrier?: string;
  tracking?: string[];
}

export interface CheckoutrClient {
  /** The orders waiting to be handed over, a page at a time, oldest first. */
  waitingOrders(): AsyncGenerator<Order[]>;
  /** The orders whose payment or state changed since then, which an acknowledgement or a further part of a shipment does not, acknowledged or not, a page at a time, longest ago first. */
  changedOrders(since: Date): AsyncGenerator<Order[]>;
  /** Undefined where the token reaches no such order. */
  order(orderId: string): Promise<Order | undefined>;
  /** When a system last began to take the order over, in milliseconds: undefined where none did, NaN where it cannot be read. */
  heldAt(orderId: string): Promise<number | undefined>;
  /** From now the buyer can no longer cancel the order. False: it is no longer to be sent. */
  hold(orderId: string): Promise<boolean>;
  /** The order was taken over under this number, and is not handed over again. */
  acknowledge(orderId: string, reference: string): Promise<unknown>;
  /** The same `key` again answers the first report. */
  fulfil(orderId: string, fulfilment: Fulfilment, key: string): Promise<unknown>;
}

const PAGE = 100;
/** Far more than wait at once in any shop. */
const MAX_PAGES = 5000;

/** On an order's timeline once a system held it. */
const HANDOVER_STARTED = 'checkoutr.order.handoverStarted';

/** The filter by an order's last change. */
const SINCE = 'updated_since';

/** The order's state no longer takes the write. */
const WRONG_STATE = 'order state';
/** Another write came first: asked again it is decided anew. */
const CHANGED = 'order changed';

const unreadable = () => new CheckoutrError('Checkoutr gave an answer that cannot be read.');

export function createCheckoutrClient(token: string, options: ApiOptions = {}): CheckoutrClient {
  const unanswered = () => new CheckoutrError('Checkoutr did not answer. Try again later.');
  const call = apiCaller(CHECKOUTR_URL, token, unanswered, options);

  function read({ status, text }: ApiAnswer): Record<string, unknown> {
    if (status === 200) return fieldsOf(text);
    const { error, field } = fieldsOf(text);
    if (status === 401) throw new CheckoutrError('Checkoutr refused the token: it is wrong, revoked or expired. Issue a new one.');
    if (status === 403) throw new CheckoutrError(`The Checkoutr token lacks a scope this app needs${field ? `: ${String(field)}` : ''}.`);
    if ([400, 404, 409, 422].includes(status) && error !== CHANGED) {
      throw new CheckoutrRefusal([error, field].filter((word) => typeof word === 'string').join(': ') || String(status));
    }
    throw new CheckoutrError(`Checkoutr is not available right now (${status}). Try again later.`);
  }

  const post = async (orderId: string, action: string, body?: object, key?: string) =>
    read(await call('POST', `orders/${encodeURIComponent(orderId)}/${action}`, body, key ? { 'idempotency-key': key } : undefined));

  async function* pages(filter: Record<string, string> = {}) {
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const query = new URLSearchParams({ ...filter, limit: String(PAGE), ...(cursor && { cursor }) });
      const { orders, next, more } = read(await call('GET', `orders?${query}`));
      if (!Array.isArray(orders)) throw unreadable();
      yield orders as Order[];
      // By their last change, even the last page names where to go on another day.
      if (typeof next !== 'string' || more === false) return;
      cursor = next;
    }
    throw new CheckoutrError('Checkoutr did not come to an end of the orders.');
  }

  return {
    waitingOrders: () => pages(),
    async *changedOrders(since) {
      try {
        yield* pages({ [SINCE]: since.toISOString() });
      } catch (error) {
        if (!(error instanceof CheckoutrRefusal && error.reason.includes(SINCE))) throw error;
        throw new CheckoutrError(
          'The Checkoutr token reaches some markets only, and with such a one orders cannot be followed for longer than a month. Issue one of a system added for every market.'
        );
      }
    },
    async order(orderId) {
      const answer = await call('GET', `orders/${encodeURIComponent(orderId)}`);
      if (answer.status === 404) return undefined;
      const { order } = read(answer);
      if (typeof order !== 'object' || order === null) throw unreadable();
      return order as Order;
    },
    async heldAt(orderId) {
      const { entries } = read(await call('GET', `orders/${encodeURIComponent(orderId)}/timeline`));
      if (!Array.isArray(entries)) throw unreadable();
      const moments = (entries as { type?: unknown; at?: unknown }[])
        .filter(({ type }) => type === HANDOVER_STARTED)
        .map(({ at }) => Date.parse(String(at)));
      return moments.length > 0 ? Math.max(...moments) : undefined;
    },
    async hold(orderId) {
      try {
        return (await post(orderId, 'handover')).held === true;
      } catch (error) {
        if (error instanceof CheckoutrRefusal && error.reason === WRONG_STATE) return false;
        throw error;
      }
    },
    acknowledge: (orderId, reference) => post(orderId, 'ack', { reference }),
    fulfil: (orderId, fulfilment, key) => post(orderId, 'fulfilments', fulfilment, key),
  };
}
