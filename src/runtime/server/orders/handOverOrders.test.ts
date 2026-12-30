import { describe, expect, it } from 'vitest';
import { handOverOrders, type MapOrder } from './handOverOrders';
import { type OrderCodes, orderCodesOf } from './orderCodes';
import { pairsIn } from './pairs';
import type { Order, OrderLine } from '../checkoutr/client';
import type { AmetrasSettings } from '../settings';
import { json, logger, moeveAnswering, refusal, soap } from '../../../../test/fakes';
import { createCheckoutrClient } from '../checkoutr/client';
import { createMoeveClient } from '../moeve/client';

const settings = {
  moeveStore: '7',
  moeveCurrency: '',
  moeveDecimalPoint: false,
  moeveCountries: 'DE=D, AT=A',
  moevePayments: 'card=KK',
  moeveDeliveries: 'dhl=C',
  moeveSalutation: '3',
  moeveDeliveryKey: '2',
  moevePriceCode: '1',
  moevePlanningCode: '',
  moeveCode1: 'X',
  moeveShippingArticle: '0009000-01',
  moeveShippingPriceCode: '',
  moeveInformationType: '',
} as AmetrasSettings;

const eur = (amount: number) => ({ amount, currency: 'EUR' });
const taxed = (amount: number) => ({ rateBasisPoints: 1900, amount: eur(amount), regime: 'regular' });
const line = (sku: string | null, over: Partial<OrderLine> = {}): OrderLine => ({
  lineId: `l-${sku}`,
  productId: 'p1',
  variantId: `v-${sku}`,
  sku,
  title: 'Table',
  quantity: 1,
  lineValue: eur(1000),
  taxes: [taxed(160)],
  fulfilled: 0,
  cancelled: 0,
  ...over,
});
const address = { country: 'DE', firstName: 'Ada', lastName: 'Example', address1: 'Weg 1', postalCode: '10115', city: 'Berlin' };
const group = { method: { id: 'dhl', name: 'DHL' }, cost: eur(490), taxes: [taxed(78)] };
const order = (number: string, over: Partial<Order> = {}): Order => ({
  orderId: `o-${number}`,
  number,
  placedAt: '2027-01-31T23:30:05Z',
  currency: 'EUR',
  market: {},
  pricesIncludeTax: true,
  totals: { total: eur(1490) },
  lines: [line('0001234-02')],
  shipping: { groups: [group] },
  paymentMethod: { app: '@acme/pay', method: 'card' },
  email: 'ada@example.test',
  shippingAddress: address,
  billingAddress: address,
  reports: [],
  ...over,
});

const WRITES = [
  'createCustomer',
  'createSalesContractHeadExt01002',
  'createAddressOfDelivery',
  'createSalesContractPositionExt01',
  'setMeansOfPayment',
  'checkSalesContractHead',
];
const out = (operation: string, inside = '') => soap(operation, `${operation}_out`, inside);
const ANSWERS: Record<string, string | Response> = {
  fetchSessionId: out('fetchSessionId', '<outputFetchSessionId><sessionId>S1</sessionId></outputFetchSessionId>'),
  createCustomer: out('createCustomer', '<outputCreateCustomer><numberOfCustomer>501</numberOfCustomer></outputCreateCustomer>'),
  createSalesContractHeadExt01002: out(
    'createSalesContractHeadExt01002',
    '<outputCreateSalesContractHeadExt01002><numberOfSalesContract>9001</numberOfSalesContract><typeOfSalesContract>1</typeOfSalesContract></outputCreateSalesContractHeadExt01002>'
  ),
  createAddressOfDelivery: soap(
    'createAddressOfDelivery',
    'createAddressOfDelivery',
    '<outputCreateAddressOfDelivery><success>J</success></outputCreateAddressOfDelivery>'
  ),
  createSalesContractPositionExt01: out('createSalesContractPositionExt01'),
  setMeansOfPayment: out('setMeansOfPayment'),
  checkSalesContractHead: out('checkSalesContractHead'),
};

interface World {
  orders: Order[];
  answers?: Record<string, string | Response>;
  /** What an order has become once it is held. */
  become?: Record<string, Partial<Order>>;
  /** What only the order read alone tells. */
  single?: Record<string, Partial<Order>>;
  /** Orders an earlier run held. */
  held?: string[];
  heldAt?: string;
  now?: string;
  heldBack?: string[];
  ackRefused?: boolean;
  codes?: Partial<OrderCodes>;
  inMoeve?: string;
  mapOrder?: MapOrder;
}

async function run({
  orders,
  answers = {},
  become = {},
  single = {},
  held = [],
  heldAt = '2027-02-01T00:00:00Z',
  heldBack = [],
  ackRefused,
  now = '2027-02-01T08:00:00Z',
  codes,
  inMoeve,
  mapOrder,
}: World) {
  /** What both sides were asked to write, in order. */
  const steps: string[] = [];
  const isHeld = new Set<string>();
  const moeve = moeveAnswering({ ...ANSWERS, ...answers });
  const moeveFetch = (async (url: string, init: RequestInit) => {
    const { length } = moeve.sent;
    try {
      return await moeve.fetcher(url, init);
    } finally {
      const { operation } = moeve.sent[length]!;
      if (WRITES.includes(operation)) steps.push(operation);
    }
  }) as typeof fetch;
  const checkoutr = (async (url: string | URL | Request, init: RequestInit = {}) => {
    const [, id = '', action] = new URL(String(url)).pathname.split('/process/')[1]!.split('/');
    if (!id) return json(200, { orders, next: null });
    if (!action)
      return json(200, { order: { ...orders.find(({ orderId }) => orderId === id), ...(isHeld.has(id) && become[id]), ...single[id] } });
    if (action === 'timeline') {
      const type = held.includes(id) ? 'checkoutr.order.handoverStarted' : 'checkoutr.order.placed';
      return json(200, { entries: [{ type, at: heldAt }] });
    }
    if (action === 'handover' && !heldBack.includes(id)) isHeld.add(id);
    steps.push(action === 'ack' ? `ack ${id} ${(JSON.parse(String(init.body)) as { reference: string }).reference}` : `${action} ${id}`);
    if (action === 'handover' && heldBack.includes(id)) return json(409, { error: 'order state' });
    if (action === 'ack' && ackRefused) return json(503, {});
    return json(200, { held: true });
  }) as typeof fetch;
  const log = logger();
  const clients = {
    moeve: createMoeveClient({ url: 'https://moeve.example.test', companyId: 1, userName: 'shop' }, { fetcher: moeveFetch }),
    checkoutr: createCheckoutrClient('cka_x', { fetcher: checkoutr }),
  };
  const result = handOverOrders(clients, log, {
    from: new Date('2027-01-01T00:00:00Z'),
    now: new Date(now),
    codes: { ...orderCodesOf(settings), ...codes },
    inMoeve: pairsIn(inMoeve),
    mapOrder,
  });
  const done = await result.catch((error: unknown) => error as Error);
  /** What one field held in each request of an operation. */
  const values = (operation: string, field: string) =>
    moeve.sent.filter((one) => one.operation === operation).map(({ body }) => new RegExp(`<${field}>([^<]*)</${field}>`).exec(body)?.[1]);
  return { done, steps, values, log, text: JSON.stringify(log.lines), reasons: log.lines.map(({ fields }) => fields?.reason) };
}

const POSITION = 'createSalesContractPositionExt01';
const HEAD = 'createSalesContractHeadExt01002';
const THROUGH = [
  'handover o-1',
  'createCustomer',
  HEAD,
  POSITION,
  POSITION,
  'setMeansOfPayment',
  'checkSalesContractHead',
  'ack o-1 9001-1-501',
];

describe('an order that goes through', () => {
  it('is held before the first write and acknowledged after the last, with all numbers MÖVE gave', async () => {
    const { done, steps } = await run({ orders: [order('1')] });
    expect(steps).toEqual(THROUGH);
    expect(done).toMatchObject({ handedOver: 1, stuck: 0, notSent: 0 });
  });

  it('has a session of its own', async () => {
    const { values } = await run({ orders: [order('1'), order('2')] });
    expect(values('fetchSessionId', 'userName')).toEqual(['shop', 'shop']);
  });

  it('carries the numbers MÖVE gave into every later step', async () => {
    const { values } = await run({ orders: [order('1', { shippingAddress: { ...address, city: 'Wien', country: 'AT' } })] });
    expect(values(HEAD, 'numberOfCustomer')).toEqual(['501']);
    expect(values('createAddressOfDelivery', 'numberOfSalesContract')).toEqual(['9001']);
    expect(values('createAddressOfDelivery', 'countryCode')).toEqual(['A']);
    expect(values(POSITION, 'numberOfSalesContract')).toEqual(['9001', '9001']);
    expect(values('setMeansOfPayment', 'numberOfCustomer')).toEqual(['501']);
  });

  it('is booked with what the buyer paid, at the local time, and closes with its last position', async () => {
    const { values } = await run({ orders: [order('1')] });
    expect([values(HEAD, 'dateOfSalesContract'), values(HEAD, 'timeOfSalesContract')]).toEqual([['20270201'], ['3005']]);
    expect(values(HEAD, 'deliveryDate')).toEqual(['20270005']);
    expect(values(HEAD, 'invoiceAmount')).toEqual(['1490']);
    expect(values(POSITION, 'itemNumber')).toEqual(['1234', '9000']);
    expect(values(POSITION, 'itemVersion')).toEqual(['2', '1']);
    expect(values(POSITION, 'positionNumber')).toEqual(['10', '20']);
    expect(values(POSITION, 'unitPrice')).toEqual(['1000', '490']);
    expect(values(POSITION, 'quantity')).toEqual(['100', '100']);
    expect(values(POSITION, 'code1')).toEqual(['X', undefined]);
    expect(values(POSITION, 'loopId')).toEqual([undefined, '*LAST']);
    expect(values('setMeansOfPayment', 'amount')).toEqual(['1490']);
    expect(values('setMeansOfPayment', 'dummy')[0]!.slice(54, 89).trim()).toBe('1');
    expect(values('createCustomer', 'dummy')).toEqual([`${' '.repeat(40)}J`]);
  });

  it('is written with a decimal point where MÖVE counts so', async () => {
    const { values } = await run({ orders: [order('1')], codes: { decimalPoint: true } });
    expect(values(POSITION, 'unitPrice')).toEqual(['10.00', '4.90']);
    expect(values(POSITION, 'quantity')).toEqual(['1.00', '1.00']);
  });

  it('splits a price that does not divide, and leaves out what was cancelled', async () => {
    const three = line('0001234-02', { quantity: 3, lineValue: eur(1200), valueAfterDiscounts: eur(1000) });
    const { values } = await run({ orders: [order('1', { lines: [three] })] });
    expect(values(POSITION, 'unitPrice')).toEqual(['334', '333', '490']);
    expect(values(POSITION, 'quantity')).toEqual(['100', '200', '100']);
    expect(values(POSITION, 'positionNumber')).toEqual(['10', '11', '20']);
    const cancelled = await run({ orders: [order('1')], become: { 'o-1': { lines: [{ ...three, cancelled: 1 }] } } });
    expect(cancelled.values(POSITION, 'quantity')).toEqual(['100', '100', '100']);
    expect(cancelled.values(HEAD, 'invoiceAmount')).toEqual(['1157']);
  });

  it('is written in the letters MÖVE has', async () => {
    const { values } = await run({ orders: [order('1', { billingAddress: { ...address, lastName: 'Šťastný & Łoś' } })] });
    expect(values('createCustomer', 'surnameOfCustomer')).toEqual(['Stastný &amp; Los']);
  });

  it('takes the reference of its payment along where MÖVE has room for it', async () => {
    const paid = (providerReference: string) => ({ 'o-1': { payments: [{ providerReference, captured: eur(1490) }] } });
    const short = await run({ orders: [order('1')], become: paid('PAY-1') });
    expect(short.values('setMeansOfPayment', 'additionalInformation')).toEqual(['PAY-1']);
    const long = await run({ orders: [order('1')], become: paid('x'.repeat(26)) });
    expect(long.values('setMeansOfPayment', 'additionalInformation')).toEqual([undefined]);
  });

  it('goes as the project changed it', async () => {
    const mapOrder: MapOrder = ({ contract }) => {
      contract.head.venderNumber = 42;
    };
    const { values } = await run({ orders: [order('1')], mapOrder });
    expect(values(HEAD, 'venderNumber')).toEqual(['42']);
  });
});

describe('an order that does not get through', () => {
  const failing = (operation: string, answer: string | Response) => run({ orders: [order('1')], answers: { [operation]: answer } });

  it.each(WRITES.filter((name) => name !== 'createAddressOfDelivery'))(
    'is neither acknowledged nor sent again after %s failed',
    async (name) => {
      for (const answer of [new Response('', { status: 500 }), out(name, refusal(7013, 'Ada Example'))]) {
        const { done, steps, text } = await failing(name, answer);
        expect(done).toBeInstanceOf(Error);
        expect(steps.filter((step) => step === 'createCustomer')).toHaveLength(1);
        expect(steps.at(-1)).toBe(name);
        expect(text).not.toContain('Ada');
      }
      const next = await run({ orders: [order('1')], held: ['o-1'] });
      expect(next.steps).toEqual([]);
      expect(next.done).toBeInstanceOf(Error);
    }
  );

  it('names the step and the reference a person needs', async () => {
    const { log } = await failing(POSITION, out(POSITION, refusal(7013, '')));
    expect(log.lines.at(-1)!.fields).toMatchObject({ order: '1', reference: '9001-1-501', step: 'position 10' });
    expect(log.lines.at(-1)!.fields!.reason).toContain('7013');
  });

  it('waits when MÖVE does not take the delivery address or gives no number', async () => {
    const elsewhere = order('1', { shippingAddress: { ...address, city: 'Bonn' } });
    const refused = '<outputCreateAddressOfDelivery><success>N</success></outputCreateAddressOfDelivery>';
    const { steps } = await run({
      orders: [elsewhere],
      answers: { createAddressOfDelivery: soap('createAddressOfDelivery', 'createAddressOfDelivery', refused) },
    });
    expect(steps.at(-1)).toBe('createAddressOfDelivery');
    expect((await failing('createCustomer', out('createCustomer'))).steps.at(-1)).toBe('createCustomer');
    expect((await failing(HEAD, out(HEAD))).steps.at(-1)).toBe(HEAD);
  });

  it('waits when Checkoutr does not take the acknowledgement', async () => {
    const { done, log } = await run({ orders: [order('1')], ackRefused: true });
    expect(done).toBeInstanceOf(Error);
    expect(log.lines.at(-1)!.fields).toMatchObject({ reference: '9001-1-501' });
  });

  it('lets others go, until three wait', async () => {
    const two = await run({ orders: [order('8'), order('9'), order('1')], held: ['o-8', 'o-9'] });
    expect(two.steps).toEqual(THROUGH);
    const three = await run({ orders: [order('7'), order('8'), order('9'), order('1')], held: ['o-7', 'o-8', 'o-9'] });
    expect(three.steps).toEqual([]);
    const broken = await run({
      orders: ['1', '2', '3', '4'].map((number) => order(number)),
      answers: { [HEAD]: out(HEAD, refusal(9999, '')) },
    });
    expect(broken.steps.filter((step) => step.startsWith('handover'))).toHaveLength(3);
  });

  it('is told even behind many that were only not sent', async () => {
    const unsendable = Array.from({ length: 60 }, (_, at) => order(`x${at}`, { lines: [line('own')] }));
    const { text } = await run({ orders: [...unsendable, order('1')], held: ['o-1'] });
    expect(text).toContain('begun before');
  });

  it('begins nothing while MÖVE opens no session', async () => {
    const { steps, done } = await failing('fetchSessionId', new Response('', { status: 500 }));
    expect([steps, done instanceof Error]).toEqual([[], true]);
  });
});

describe('an order begun before', () => {
  it.each<[string, Partial<Order>]>([
    ['shipped', { lines: [line('0001234-02', { fulfilled: 1 })] }],
    ['no longer sendable', { lines: [line('own')] }],
    ['erased', { email: undefined, personErased: {} }],
    ['from before the start', { placedAt: '2026-12-01T00:00:00Z' }],
  ])('still waits for a person when it is %s', async (_, over) => {
    const { steps, done } = await run({ orders: [order('1', over)], held: ['o-1'] });
    expect([steps, done instanceof Error]).toEqual([[], true]);
  });
});

describe('an order another system held before the start', () => {
  it('is marked as done and blocks nothing', async () => {
    const orders = ['7', '8', '9'].map((number) => order(number, { placedAt: '2026-12-01T00:00:00Z' }));
    const { steps } = await run({ orders: [...orders, order('1')], held: ['o-7', 'o-8', 'o-9'], heldAt: '2026-12-01T01:00:00Z' });
    expect(steps).toEqual(['ack o-7 before MÖVE', 'ack o-8 before MÖVE', 'ack o-9 before MÖVE', ...THROUGH]);
  });

  it('waits for a person where the moment cannot be read', async () => {
    expect((await run({ orders: [order('1')], held: ['o-1'], heldAt: '' })).steps).toEqual([]);
  });
});

describe('an order that cannot be sent', () => {
  it('is not to be entered by hand when it was shipped after it was held', async () => {
    const become = { 'o-1': { lines: [line('0001234-02', { fulfilled: 1 })] } };
    const { text, done } = await run({ orders: [order('1')], become, ackRefused: true });
    expect(done).toBeInstanceOf(Error);
    expect(text).toContain('Do not enter it in MÖVE');
  });

  it('fails the run where its date cannot be read', async () => {
    const { steps, done } = await run({ orders: [order('2', { placedAt: 'soon' }), order('1')] });
    expect(done).toBeInstanceOf(Error);
    expect(steps).toEqual(THROUGH);
  });

  it('fails the run once it is a day old', async () => {
    const orders = [order('1', { lines: [line('own')] })];
    expect((await run({ orders, now: '2027-02-01T23:00:00Z' })).done).toMatchObject({ notSent: 1 });
    expect((await run({ orders, now: '2027-02-02T00:00:00Z' })).done).toBeInstanceOf(Error);
  });

  it('waits for a person when it became so after it was held', async () => {
    const { steps, done, text } = await run({ orders: [order('1')], become: { 'o-1': { lines: [line('own')] } } });
    expect(steps).toEqual(['handover o-1']);
    expect(done).toBeInstanceOf(Error);
    expect(text).toContain('MÖVE holds nothing of it');
  });
});

describe('the money of an order', () => {
  const half = [line('0001234-02', { quantity: 2, cancelled: 1 })];

  it('holds it back where more was given back than its cancelled units', async () => {
    const refunds = (amount: number, state = 'refunded') => ({ 'o-1': { refunds: [{ amount: eur(amount), state }] } });
    expect((await run({ orders: [order('1')], single: refunds(1) })).steps).toEqual([]);
    expect((await run({ orders: [order('1')], single: refunds(1, 'failed') })).steps).toEqual(THROUGH);
    expect((await run({ orders: [order('1', { lines: half })], single: refunds(500) })).done).toMatchObject({ handedOver: 1 });
  });

  it('holds it back where it is only taken at shipment', async () => {
    const paid = (captured: number) => ({ 'o-1': { payments: [{ providerReference: null, captured: eur(captured) }] } });
    const orders = [order('1', { captureTiming: 'atShipment' })];
    expect((await run({ orders, single: paid(0) })).steps).toEqual([]);
    expect((await run({ orders, single: paid(1490) })).steps).toEqual(THROUGH);
    const rest = [order('1', { captureTiming: 'atShipment', lines: half })];
    expect((await run({ orders: rest, single: paid(990) })).done).toMatchObject({ handedOver: 1 });
  });

  it('must add up with cancelled units too', async () => {
    expect((await run({ orders: [order('1', { lines: half, totals: { total: eur(9999) } })] })).steps).toEqual([]);
  });

  it('holds its tax where prices are net, and none under reverse charge', async () => {
    const net = await run({ orders: [order('1', { pricesIncludeTax: false, totals: { total: eur(1728) } })] });
    expect(net.values(POSITION, 'unitPrice')).toEqual(['1160', '568']);
    const relieved = (amount: number) => [{ rateBasisPoints: 0, amount: eur(0), regime: 'reverseCharge', relieved: eur(amount) }];
    const reverse = await run({
      orders: [
        order('1', {
          totals: { total: eur(1252) },
          lines: [line('0001234-02', { taxes: relieved(160) })],
          shipping: { groups: [{ ...group, taxes: relieved(78) }] },
        }),
      ],
    });
    expect(reverse.values(POSITION, 'unitPrice')).toEqual(['840', '412']);
  });
});

describe('the mapping of a project', () => {
  type Contract = Parameters<MapOrder>[0]['contract'];
  it.each<[string, (contract: Contract) => unknown]>([
    ['left no position', ({ positions }) => positions.splice(0)],
    ['not whole', ({ positions }) => Object.assign(positions[0]!, { itemNumber: 1.5 })],
    ['do not add up', ({ positions }) => Object.assign(positions[0]!, { unitPrice: '1' })],
    ['do not add up', ({ payment }) => Object.assign(payment, { amount: '1' })],
    ['do not add up', ({ head }) => Object.assign(head, { invoiceAmount: '1' })],
  ])('keeps an order back: %s', async (reason, change) => {
    const mapOrder: MapOrder = ({ contract }) => {
      change(contract);
    };
    const { steps, reasons } = await run({ orders: [order('1')], mapOrder });
    expect(steps).toEqual([]);
    expect(reasons[0]).toContain(reason);
  });
});

it('takes no amount from a mapping that is written another way than MÖVE counts', async () => {
  const mapOrder: MapOrder = ({ contract }) => {
    contract.head.invoiceAmount = '1490';
  };
  expect((await run({ orders: [order('1')], codes: { decimalPoint: true }, mapOrder })).steps).toEqual([]);
});

describe('a person', () => {
  it('names the contract of an order that is in MÖVE, or marks it as done by hand', async () => {
    const { steps, done, text } = await run({ orders: [order('1'), order('2')], held: ['o-1', 'o-2'], inMoeve: '1=9001-1-501, 2' });
    expect(steps).toEqual(['ack o-1 9001-1-501', 'ack o-2 handled by hand']);
    expect(text).not.toContain('No waiting order');
    expect(done).toMatchObject({ handledByHand: 2 });
  });

  it('is told of a reference that is none and of a number no order has', async () => {
    const { steps, text } = await run({ orders: [order('1')], inMoeve: '1=9001, 5=1-1-1' });
    expect(steps).toEqual([]);
    expect(text).toContain('a reference that is none');
    expect(text).toContain('"order":"5"');
  });

  it('is told of a reference given to two orders', async () => {
    const { steps, done } = await run({ orders: [order('1'), order('2')], inMoeve: '1=9-1-5, 2=9-1-5' });
    expect(steps).toEqual([]);
    expect(done).toMatchObject({ notSent: 2 });
  });

  it('finds every order marked by hand in the log', async () => {
    const { log } = await run({ orders: [order('1')], inMoeve: '1' });
    expect(log.lines[0]!.fields).toEqual({ order: '1', reference: 'handled by hand' });
  });
});

describe('an order MÖVE would book wrongly', () => {
  it.each<[string, Partial<Order>, Partial<OrderCodes>?]>([
    ['is no article of MÖVE', { lines: [line('SKU-1')] }],
    ['is no article of MÖVE', { lines: [line(null)] }],
    ['does not say its tax', { lines: [line('0001234-02', { taxes: undefined })] }],
    ['do not add up', { totals: { total: eur(1491) } }],
    ['trades in EUR', { currency: 'CHF' }],
    ['shipped already', { lines: [line('0001234-02', { quantity: 2, fulfilled: 1 })] }],
    ['no shipping method', { shipping: null }],
    ['several addresses', { shipping: { groups: [group, { ...group, method: { id: 'other', name: '' } }] } }],
    ['several addresses', { shipping: { groups: [{ ...group, deliveryAddress: {} }] } }],
    ['no code for post', { shipping: { groups: [{ ...group, method: { id: 'post', name: '' } }] } }],
    ['no code for invoice', { paymentMethod: { app: '', method: 'invoice' } }],
    ['no code for FR', { shippingAddress: { ...address, country: 'FR' } }],
    ['setting Shipping article is empty', {}, { shipping: undefined }],
    ['longer than the 30', { billingAddress: { ...address, address1: 'x'.repeat(31) } }],
    ['cannot store', { shippingAddress: { ...address, lastName: '山田' } }],
    ['not complete', { billingAddress: { ...address, lastName: ' ' } }],
    ["buyer's data was erased", { email: undefined, personErased: {} }],
    ['cannot be read', { lines: undefined as never }],
  ])('is not begun: %s', async (reason, over, codes) => {
    const { steps, reasons, done, text } = await run({ orders: [order('1', over), order('2')], codes });
    expect(reasons[0]).toContain(reason);
    expect(steps.filter((step) => step.endsWith('o-1'))).toEqual([]);
    if (!codes) expect(done).toMatchObject({ notSent: 1, handedOver: 1 });
    expect(text).not.toMatch(/Ada|Example|xxxx|山田/);
  });

  it('is not begun when the mapping of the project fails, and its words stay out of the log', async () => {
    const mapOrder = () => {
      throw new RangeError('Ada');
    };
    const { steps, text } = await run({ orders: [order('1')], mapOrder });
    expect(steps).toEqual([]);
    expect(text).toContain('RangeError');
    expect(text).not.toContain('Ada');
  });
});

describe('an order that is not to go', () => {
  it('is left alone when it was cancelled meanwhile', async () => {
    const { steps, done } = await run({ orders: [order('1')], heldBack: ['o-1'] });
    expect(steps).toEqual(['handover o-1']);
    expect(done).toMatchObject({ notSent: 1 });
  });

  it('is marked as done when it was placed before the start or shipped without MÖVE', async () => {
    const shipped = [line('0001234-02', { fulfilled: 1 })];
    const { steps } = await run({
      orders: [order('1', { placedAt: '2026-12-31T23:59:59Z' }), order('2', { lines: shipped }), order('3')],
      become: { 'o-3': { lines: shipped } },
    });
    expect(steps).toEqual(['ack o-1 before MÖVE', 'ack o-2 shipped without MÖVE', 'handover o-3', 'ack o-3 shipped without MÖVE']);
  });

  it('stops the run when the token may not read the buyer', async () => {
    const { done, steps } = await run({ orders: [order('1', { email: undefined })] });
    expect((done as Error).message).toContain('orders.pii:read');
    expect(steps).toEqual([]);
  });
});

describe('the settings of the orders', () => {
  it('are told all at once where they do not fit', () => {
    const wrong = {
      ...settings,
      moeveStore: 'main',
      moeveCountries: 'DE',
      moevePayments: '',
      moeveDeliveries: 'shop=H',
      moeveShippingArticle: '9',
    };
    expect(() => orderCodesOf(wrong)).toThrow(
      /Store.*Countries.*Payment methods.*Shipping methods.*Shipping article|Shipping methods.*Shipping article.*Store/
    );
    expect(() => orderCodesOf({ ...settings, moeveCountries: 'DE' })).toThrow('Countries');
  });
});
