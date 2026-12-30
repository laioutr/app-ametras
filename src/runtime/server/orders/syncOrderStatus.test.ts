import { describe, expect, it } from 'vitest';
import { syncOrderStatus } from './syncOrderStatus';
import type { Fulfilment, Order, OrderLine } from '../checkoutr/client';
import { json, logger, refusal, soap } from '../../../../test/fakes';
import { createCheckoutrClient } from '../checkoutr/client';
import { createMoeveClient } from '../moeve/client';

const POSITIONS = 'fetchTenPositionsOfSalesContract002';

const line = (lineId: string, over: Partial<OrderLine> = {}) =>
  ({ lineId, sku: '0001234-01', quantity: 1, fulfilled: 0, cancelled: 0, ...over }) as OrderLine;
const order = (number: string, over: Partial<Order> = {}) =>
  ({
    orderId: `o-${number}`,
    number,
    paymentState: 'paid',
    updatedAt: '2027-03-01T00:00:00Z',
    acknowledgement: { reference: `${number}-1-501` },
    lines: [line('a')],
    reports: [],
    ...over,
  }) as unknown as Order;

/** A position of MÖVE; one unit of the first article, still on its way. */
const position = (positionNumber: number, over: Record<string, string | number> = {}, tracking: string[][] = []) => {
  const fields = { positionNumber, itemNumber: 1234, itemVersion: 1, quantity: 100, status: 4, dateOfDispatch: 0, ...over };
  const numbers = tracking.map(
    ([one = '', two = '']) => `<outputStruct><trackingNumber1>${one}</trackingNumber1><trackingNumber2>${two}</trackingNumber2></outputStruct>`
  );
  const inside = Object.entries(fields).map(([name, value]) => `<${name}>${value}</${name}>`);
  return `<outputFetchTenPositionsOfSalesContract002List>${inside.join('')}${numbers.join('')}</outputFetchTenPositionsOfSalesContract002List>`;
};
const SENT = { dateOfDispatch: 20270309 };
const EMPTY = position(0, { itemNumber: 0, itemVersion: 0, quantity: 0, status: '' });
const part = (inside: string, loopId = '') =>
  soap(POSITIONS, `${POSITIONS}_out`, `${inside}<session><companyId>1</companyId><loopId>${loopId}</loopId></session>`);

interface World {
  orders: Order[];
  /** What MÖVE holds, by the number of the sales contract; a list of parts where it takes several. */
  contracts?: Record<string, string | string[]>;
  /** What an order has become since the page was read. */
  become?: Partial<Order>;
  refused?: boolean;
  /** Shipments Checkoutr answers with this status, by the order. */
  failing?: Record<string, number>;
  /** The shipment is written and its answer lost. */
  lost?: boolean;
  decimalPoint?: boolean;
  now?: string;
  budgetMs?: number;
  perPage?: number;
}

async function run({ orders, contracts = {}, become = {}, refused, failing = {}, lost, decimalPoint = false, now = '2027-03-10T08:00:00Z', budgetMs, perPage = 100 }: World) {
  const asked: string[] = [];
  const sessions: string[] = [];
  const moeveFetch = (async (_url: string, init: RequestInit) => {
    const body = String(init.body);
    if (body.includes('<ser:fetchSessionId>')) {
      sessions.push('S');
      return new Response(soap('fetchSessionId', 'fetchSessionId_out', '<outputFetchSessionId><sessionId>S</sessionId></outputFetchSessionId>'));
    }
    const read = (name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(body)?.[1];
    const contract = read('numberOfSalesContract')!;
    const loopId = read('loopId');
    asked.push([contract, read('typeOfSalesContract'), read('numberOfCustomer'), ...(loopId ? [loopId] : [])].join('-'));
    const held = contracts[contract];
    if (held === undefined) throw new TypeError('fetch failed');
    return new Response([held].flat()[Number(loopId ?? 0)]);
  }) as typeof fetch;

  const reads: URLSearchParams[] = [];
  const fulfilled: { orderId: string; key: string | null; body: Fulfilment }[] = [];
  const checkoutr = (async (url: string | URL | Request, init: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(String(url));
    const [, id = '', action] = pathname.split('/process/')[1]!.split('/');
    if (!id) {
      reads.push(searchParams);
      const start = Number(searchParams.get('cursor') ?? 0);
      const next = start + perPage;
      return json(200, { orders: orders.slice(start, next), next: String(next), more: next < orders.length });
    }
    if (!action) return json(200, { order: { ...orders.find(({ orderId }) => orderId === id), ...become } });
    expect(action).toBe('fulfilments');
    if (refused) return json(409, { error: 'line quantity' });
    if (failing[id]) return json(failing[id], { error: 'order changed' });
    const key = new Headers(init.headers).get('idempotency-key');
    fulfilled.push({ orderId: id, key, body: JSON.parse(String(init.body)) as Fulfilment });
    return lost ? json(503, {}) : json(200, {});
  }) as typeof fetch;

  const log = logger();
  const clients = {
    moeve: createMoeveClient({ url: 'https://moeve.example.test', companyId: 1, userName: 'shop' }, { fetcher: moeveFetch }),
    checkoutr: createCheckoutrClient('cka_x', { fetcher: checkoutr }),
  };
  const done = await syncOrderStatus(clients, log, { decimalPoint, now: new Date(now), budgetMs }).catch((error: unknown) => error as Error);
  return { done, asked, sessions, reads, fulfilled, bodies: fulfilled.map(({ body }) => body), messages: log.lines.map(({ message }) => message), log };
}

describe('which orders are looked up', () => {
  it('those MÖVE has and that still have something to ship', async () => {
    const orders = [
      order('1'),
      order('2', { acknowledgement: null }),
      order('3', { acknowledgement: { reference: 'handled by hand' } }),
      order('4', { paymentState: 'refunded', lines: [line('a', { fulfilled: 1 })] }),
      order('5', { lines: [line('a', { quantity: 2, fulfilled: 1, cancelled: 1 })] }),
      order('6', { paymentState: 'authorized', acknowledgement: { reference: '77-2-88' } }),
      order('7', { paymentState: 'partially_refunded' }),
    ];
    const contracts = { 1: part(position(10)), 77: part(position(10)), 7: part(position(10)) };
    const { asked, done, bodies, messages } = await run({ orders, contracts });
    expect(asked).toEqual(['77-2-88', '1-1-501', '7-1-501']);
    expect(done).toMatchObject({ followed: 3, fulfilments: 0 });
    expect(bodies).toEqual([]);
    expect(messages).toEqual([]);
  });

  it('page by page to the end, whenever they were placed', async () => {
    const contracts = { 1: part(position(10)), 2: part(position(10)), 3: part(position(10)) };
    const { asked, reads, sessions } = await run({ orders: ['1', '2', '3'].map((number) => order(number)), contracts, perPage: 2 });
    expect(asked).toHaveLength(3);
    expect(reads.map((query) => query.get('cursor'))).toEqual([null, '2']);
    expect(reads.map((query) => query.get('updated_since'))).toEqual(['2026-03-10T08:00:00.000Z', '2026-03-10T08:00:00.000Z']);
    expect(sessions).toHaveLength(1);
  });

  it('for a year at most, and the log says so before', async () => {
    const orders = [order('1', { updatedAt: '2026-04-01T00:00:00Z' })];
    const { messages } = await run({ orders, contracts: { 1: part(position(10)) } });
    expect(messages).toEqual([expect.stringContaining('no longer followed')]);
  });

  const many = Array.from({ length: 1100 }, (_, at) => order(String(at + 1)));
  const waiting = Object.fromEntries(many.map(({ number }) => [number, part(position(10))]));

  it('from another place each hour where they are more than a run gets through, with a session for each hundred', async () => {
    const first = await run({ orders: many, contracts: waiting });
    const next = await run({ orders: many, contracts: waiting, now: '2027-03-10T09:00:00Z' });
    expect(first.asked).toHaveLength(1100);
    expect(new Set(first.asked).size).toBe(1100);
    expect(first.asked[0]).not.toBe(next.asked[0]);
    expect(first.sessions).toHaveLength(11);
    const unpaidOnes = many.map((one) => ({ ...one, paymentState: 'authorized' }));
    expect((await run({ orders: unpaidOnes, contracts: waiting })).asked[0]).not.toBe(
      (await run({ orders: unpaidOnes, contracts: waiting, now: '2027-03-10T09:00:00Z' })).asked[0]
    );
  });

  it('until its time is up, which it does not keep to itself', async () => {
    const { done, asked } = await run({ orders: many.slice(0, 2), contracts: waiting, budgetMs: 0 });
    expect(asked).toEqual([]);
    expect(String(done)).toContain('did not get to: 2');
  });
});

describe('a shipment', () => {
  it.each([
    ['dispatched yesterday', SENT, true],
    ['delivered as written with a zero', { status: '08' }, true],
    ['to be dispatched today', { dateOfDispatch: 20270310 }, false],
    ['delivered', { status: 8 }, true],
    ['collected or handed over', { status: 10 }, true],
    ['planned for tomorrow', { dateOfDispatch: 20270311 }, false],
    ['on its way to the shop', { status: 7 }, false],
    ['cancelled after all', { ...SENT, status: 20 }, false],
    ['cancelled as written with a zero', { ...SENT, status: '020' }, false],
  ])('is read from a position that is %s', async (_what, state, isShipped) => {
    const { bodies } = await run({ orders: [order('1')], contracts: { 1: part(position(10, state)) } });
    expect(bodies).toEqual(isShipped ? [{ lines: [{ lineId: 'a', quantity: 1 }] }] : []);
  });

  it('carries its tracking numbers, one report for each parcel', async () => {
    const lines = [line('a', { quantity: 3 }), line('b', { sku: '0005555-02' }), line('c', { sku: '0006666-01' })];
    const contract = part(
      position(10, { ...SENT, quantity: 200 }, [['T1', 'T2'], ['T1']]) +
        position(20, { ...SENT, itemNumber: 5555, itemVersion: 2 }, [['T1', 'T2']]) +
        position(30, { ...SENT, itemNumber: 6666 }, [['T3']]) +
        position(11, {}, [['T4']]) +
        EMPTY
    );
    const { bodies, done, messages } = await run({ orders: [order('1', { lines })], contracts: { 1: contract } });
    expect(bodies).toEqual([
      {
        lines: [
          { lineId: 'a', quantity: 2 },
          { lineId: 'b', quantity: 1 },
        ],
        tracking: ['T1', 'T2'],
      },
      { lines: [{ lineId: 'c', quantity: 1 }], tracking: ['T3'] },
    ]);
    expect(done).toMatchObject({ fulfilments: 2 });
    expect(messages).toEqual([]);
  });

  it('names a line once, though two of its positions are in one parcel', async () => {
    const contract = part(position(10, SENT, [['T1']]) + position(11, SENT, [['T1']]));
    const { bodies } = await run({ orders: [order('1', { lines: [line('a', { quantity: 2 })] })], contracts: { 1: contract } });
    expect(bodies).toEqual([{ lines: [{ lineId: 'a', quantity: 2 }], tracking: ['T1'] }]);
  });

  it('leaves out numbers Checkoutr would refuse the report for', async () => {
    const many = Array.from({ length: 6 }, (_, at) => [`A${at}`, `B${at}`]);
    const contract = part(position(10, SENT, [['x'.repeat(129)], ...many]));
    const { bodies } = await run({ orders: [order('1')], contracts: { 1: contract } });
    expect(bodies[0]!.tracking).toEqual(many.flat().slice(0, 10));
  });

  it('is read from every part of a long contract', async () => {
    const lines = [line('a'), line('b', { sku: '0005555-01' })];
    const parts = [part(position(10, SENT), '1'), part(position(20, { ...SENT, itemNumber: 5555 }), '*LAST')];
    const { asked, bodies } = await run({ orders: [order('1', { lines })], contracts: { 1: parts } });
    expect(asked).toEqual(['1-1-501', '1-1-501-1']);
    expect(bodies[0]!.lines).toHaveLength(2);
  });

  it('fills the lines of one article in turn, whatever number the positions have', async () => {
    const lines = [line('a', { quantity: 2, cancelled: 1 }), line('b', { quantity: 2 })];
    const contract = part(position(1, SENT) + position(2, SENT) + position(3));
    const { bodies } = await run({ orders: [order('1', { lines })], contracts: { 1: contract } });
    expect(bodies).toEqual([
      {
        lines: [
          { lineId: 'a', quantity: 1 },
          { lineId: 'b', quantity: 1 },
        ],
      },
    ]);
  });

  it('is not reported again, and the rest under its own number', async () => {
    const lines = [line('a', { quantity: 3, fulfilled: 2 })];
    const reports = [{ kind: 'fulfilment', tracking: ['T2'] }];
    const contract = part(position(10, SENT, [['T9']]) + position(11, SENT, [['T2']]) + position(12, SENT));
    const { bodies } = await run({ orders: [order('1', { lines, reports })], contracts: { 1: contract } });
    expect(bodies).toEqual([{ lines: [{ lineId: 'a', quantity: 1 }], tracking: ['T9'] }]);
  });

  it('is not reported when somebody entered it since', async () => {
    const become = { lines: [line('a', { fulfilled: 1 })] };
    const { bodies } = await run({ orders: [order('1')], contracts: { 1: part(position(10, SENT)) }, become });
    expect(bodies).toEqual([]);
  });

  it('is not a component of a set, bought by itself too', async () => {
    const lines = [line('set', { sku: '0009000-01' }), line('chair')];
    const contract = part(position(10, { itemNumber: 9000 }) + position(10, { ...SENT, componentNumber: 1 }) + position(20));
    const { bodies, messages } = await run({ orders: [order('1', { lines })], contracts: { 1: contract } });
    expect(bodies).toEqual([]);
    expect(messages).toEqual([]);
  });

  it('is not one that came back, which a person decides on', async () => {
    const back = position(10, { ...SENT, dateOfGoodsReturnedFromCustomer: 20270309 });
    const { bodies, done } = await run({ orders: [order('1')], contracts: { 1: part(back) } });
    expect(bodies).toEqual([]);
    expect(done).toMatchObject({ notCounted: 1 });
    // Reported before it came back.
    const lines = [line('a', { quantity: 2, fulfilled: 1 })];
    const told = await run({ orders: [order('1', { lines })], contracts: { 1: part(back + position(11)) } });
    expect([told.bodies, told.messages]).toEqual([[], []]);
    // Whether the one reported is the one that came back, nobody knows.
    const both = await run({ orders: [order('1', { lines })], contracts: { 1: part(back + position(11, SENT)) } });
    expect([both.bodies, (both.done as { notCounted: number }).notCounted]).toEqual([[], 1]);
  });

  it('whose answer was lost has the same key when it is sent again', async () => {
    const world = { orders: [order('1')], contracts: { 1: part(position(10, SENT)) } };
    const lost = await run({ ...world, lost: true });
    expect(lost.done).toMatchObject({ unanswered: 1, fulfilments: 0 });
    expect((await run(world)).fulfilled[0]!.key).toBe(lost.fulfilled[0]!.key);
  });

  it('has the same key when it is sent again, and another one for the next units', async () => {
    const keyWith = async (fulfilled: number) => {
      const orders = [order('1', { lines: [line('a', { quantity: 2, fulfilled })] })];
      return (await run({ orders, contracts: { 1: part(position(10, SENT) + position(11, fulfilled ? SENT : {})) } })).fulfilled[0]!.key;
    };
    expect(await keyWith(0)).toBe(await keyWith(0));
    expect(await keyWith(0)).not.toBe(await keyWith(1));
  });

  it('is counted the way MÖVE writes quantities', async () => {
    const orders = [order('1', { lines: [line('a', { quantity: 2 })] })];
    const contracts = { 1: part(position(10, { ...SENT, quantity: '2.00' })) };
    expect((await run({ orders, contracts, decimalPoint: true })).bodies[0]!.lines).toEqual([{ lineId: 'a', quantity: 2 }]);
    expect((await run({ orders, contracts })).bodies).toEqual([]);
  });

  it('refused by Checkoutr keeps no other order back', async () => {
    const contracts = { 1: part(position(10, SENT)), 2: part(position(10, SENT)) };
    const { done, messages } = await run({ orders: [order('1'), order('2')], contracts, refused: true });
    expect(done).toMatchObject({ followed: 2, refused: 2, fulfilments: 0 });
    expect(messages).toHaveLength(2);
  });
});

describe('what a person has to see to', () => {
  const two = [line('a', { quantity: 3, cancelled: 1 })];

  it('units MÖVE cancelled', async () => {
    const contract = part(position(10) + position(11, { status: 20 }));
    const { done, log, bodies } = await run({ orders: [order('1', { lines: two })], contracts: { 1: contract } });
    expect(done).toMatchObject({ cancelledInMoeve: 1, cancelledInCheckoutr: 0 });
    expect(log.lines).toEqual([{ message: expect.stringContaining('Nothing was given back') as string, fields: { order: '1', units: '1' } }]);
    expect(bodies).toEqual([]);
  });

  it('not once they are cancelled in Checkoutr too', async () => {
    const lines = [line('a', { quantity: 2, cancelled: 1 })];
    const contract = part(position(10) + position(11, { status: 20 }));
    expect((await run({ orders: [order('1', { lines })], contracts: { 1: contract } })).messages).toEqual([]);
  });

  it('units only Checkoutr cancelled, of which no more is reported than it has left', async () => {
    const contract = part(position(10, { ...SENT, quantity: 300 }));
    const { done, bodies, log } = await run({ orders: [order('1', { lines: two })], contracts: { 1: contract } });
    expect(bodies).toEqual([{ lines: [{ lineId: 'a', quantity: 2 }] }]);
    expect(done).toMatchObject({ cancelledInCheckoutr: 1, cancelledInMoeve: 0 });
    expect(log.lines).toEqual([{ message: expect.stringContaining('Take them out of MÖVE') as string, fields: { order: '1', units: '1' } }]);
  });

  it.each([
    ['is partly shipped', position(10, { ...SENT, status: 9 })],
    ['has half a unit', position(10, { ...SENT, quantity: 50 })],
    ['has no quantity', position(10, { ...SENT, quantity: '' })],
    ['takes a unit back', position(10, { ...SENT, quantity: -100 })],
  ])('a position that %s', async (_what, vague) => {
    const { bodies, messages, done } = await run({ orders: [order('1')], contracts: { 1: part(vague) } });
    expect(bodies).toEqual([]);
    expect(done).toMatchObject({ notCounted: 1, cancelledInMoeve: 0 });
    expect(messages).toEqual([expect.stringContaining('does not say how many units')]);
  });

  it('a position MÖVE names twice, which counts once', async () => {
    const orders = [order('1', { lines: [line('a', { quantity: 2 })] })];
    const { bodies, done } = await run({ orders, contracts: { 1: part(position(10, SENT) + position(10, SENT)) } });
    expect(bodies).toEqual([{ lines: [{ lineId: 'a', quantity: 1 }] }]);
    expect(done).toMatchObject({ notCounted: 1 });
  });

  it('an article MÖVE has no position of', async () => {
    const { log, done } = await run({ orders: [order('1')], contracts: { 1: part(position(10, { ...SENT, itemVersion: 2 })) } });
    expect(done).toMatchObject({ notCounted: 1, fulfilments: 0 });
    expect(log.lines[0]!.fields).toEqual({ order: '1', articles: '0001234-01' });
    const lines = ['X-1', 'X-2', null].map((sku, at) => line(String(at), { sku }));
    const strange = await run({ orders: [order('1', { lines })], contracts: { 1: part(position(10)) } });
    expect(strange.log.lines[0]!.fields).toEqual({ order: '1', articles: 'X-1, X-2, without a SKU' });
  });

  it('a contract MÖVE does not know', async () => {
    const nothing = part(refusal(18, 'Keine Daten'));
    const { done, log } = await run({ orders: [order('1'), order('2')], contracts: { 1: nothing, 2: part(EMPTY) } });
    expect(done).toMatchObject({ unknown: 2 });
    expect(log.lines[0]!.fields).toEqual({ order: '1', reference: '1-1-501' });
  });
});

describe('an order whose money is at stake', () => {
  const unpaid = { paymentState: 'authorized' };
  const partly = part(position(10, { status: 9 }));

  it.each([
    ['cannot be counted', partly],
    ['is not in MÖVE', part(EMPTY)],
    ['is refused by MÖVE', part(refusal(7017, 'gesperrt'))],
  ])('fails the run where it %s, once the others are through', async (_what, contract) => {
    const orders = [order('1', unpaid), order('2')];
    const { done, fulfilled, log } = await run({ orders, contracts: { 1: contract, 2: part(position(10, SENT)) } });
    expect(String(done)).toContain('wait for a person: 1;');
    expect(fulfilled.map(({ orderId }) => orderId)).toEqual(['o-2']);
    expect(log.lines[0]!.fields).toMatchObject({ order: '1' });
    // The same with an order that is paid is told of alone.
    expect((await run({ orders: [order('1')], contracts: { 1: contract } })).done).not.toBeInstanceOf(Error);
  });

  it('fails it where Checkoutr refuses the shipment', async () => {
    const { done } = await run({ orders: [order('1', unpaid)], contracts: { 1: part(position(10, SENT)) }, refused: true });
    expect(done).toBeInstanceOf(Error);
  });

  it('is named, however many there are', async () => {
    const orders = Array.from({ length: 60 }, (_, at) => order(String(at + 1), unpaid));
    const { log } = await run({ orders, contracts: Object.fromEntries(orders.map(({ number }) => [number, partly])) });
    expect(log.lines).toHaveLength(60);
  });

  it.each(['pending_payment', 'expired', 'refunded', 'cancelled'])('is no longer paid (%s), and MÖVE would ship it', async (paymentState) => {
    const lines = [line('a', { cancelled: paymentState === 'cancelled' ? 1 : 0 })];
    const one = [order('1', { paymentState, lines })];
    const still = await run({ orders: one, contracts: { 1: part(position(10)) } });
    expect(String(still.done)).toContain('wait for a person: 1;');
    expect(still.log.lines[0]!.fields).toEqual({ order: '1', paymentState });
    const unclear = await run({ orders: one, contracts: { 1: part(position(10, { quantity: 'x' })) } });
    expect(String(unclear.done)).toContain('wait for a person: 1;');
    for (const nothingLeft of [position(10, { status: 20 }), EMPTY]) {
      const { done, bodies, messages } = await run({ orders: one, contracts: { 1: part(nothingLeft) } });
      expect([done, bodies, messages]).toEqual([expect.objectContaining({ unpaid: 0, unknown: 0 }), [], []]);
    }
    const gone = await run({ orders: one, contracts: { 1: part(position(10, SENT)) } });
    expect(gone.done).toMatchObject({ unpaid: paymentState === 'refunded' ? 0 : 1 });
    expect(gone.bodies).toEqual([]);
    expect(gone.messages).toHaveLength(paymentState === 'refunded' ? 0 : 1);
  });

  it('is not taken from a shipment two orders name', async () => {
    const orders = [
      order('1', { lines: [line('a', { fulfilled: 1 })] }),
      order('2', { ...unpaid, acknowledgement: { reference: '01-1-501' } }),
    ];
    const { done, bodies } = await run({ orders, contracts: { 1: part(position(10, SENT)) } });
    expect(bodies).toEqual([]);
    expect(done).toBeInstanceOf(Error);
  });
});

describe('an order MÖVE gives no answer to', () => {
  const sent = part(position(10, SENT));

  it('for a reason of its own never ends the run', async () => {
    const refused = part(refusal(7017, 'gesperrt'));
    const orders = ['1', '2', '3', '4'].map((number) => order(number));
    const { fulfilled, done } = await run({ orders, contracts: { 1: refused, 2: refused, 3: refused, 4: sent } });
    expect(done).toMatchObject({ unanswered: 3 });
    expect(fulfilled.map(({ orderId }) => orderId)).toEqual(['o-4']);
  });

  it('is none of MÖVE where its numbers cannot be', async () => {
    const orders = ['99999999999-1-5', '0-1-5'].map((reference) => order('9', { acknowledgement: { reference } }));
    expect((await run({ orders: [...orders, order('2')], contracts: { 2: sent } })).asked).toEqual(['2-1-501']);
  });

  it('or Checkoutr none, keeps those behind it from nothing', async () => {
    const orders = [order('1'), order('2', { lines: [line('a')], reports: undefined }), order('3'), order('4')];
    const contracts = { 1: sent, 2: sent, 3: sent, 4: sent };
    const { done, fulfilled } = await run({ orders, contracts, failing: { 'o-1': 409, 'o-3': 500 } });
    expect(done).toMatchObject({ unanswered: 3 });
    expect(fulfilled.map(({ orderId }) => orderId)).toEqual(['o-4']);
    const down = await run({ orders, contracts, failing: { 'o-1': 500, 'o-3': 500, 'o-4': 500 } });
    expect(down.done).toBeInstanceOf(Error);
    expect(down.asked).toHaveLength(4);
  });

  it('or a fault, never ends the run', async () => {
    const fault =
      '<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><S:Fault><faultstring>kaputt</faultstring></S:Fault></S:Body></S:Envelope>';
    const orders = ['1', '2', '3', '4'].map((number) => order(number));
    const { fulfilled } = await run({ orders, contracts: { 1: fault, 2: fault, 3: fault, 4: sent } });
    expect(fulfilled.map(({ orderId }) => orderId)).toEqual(['o-4']);
  });

  it('is one order, listed twice while it changed', async () => {
    const { fulfilled, done } = await run({ orders: [order('1'), order('1')], contracts: { 1: sent } });
    expect(fulfilled).toHaveLength(1);
    expect(done).toMatchObject({ followed: 1, notCounted: 0 });
  });

  it('ends the run where Checkoutr is down', async () => {
    const orders = ['1', '2', '3', '4'].map((number) => order(number));
    const contracts = { 1: sent, 2: sent, 3: sent, 4: sent };
    const { done, asked } = await run({ orders, contracts, failing: { 'o-1': 500, 'o-2': 500, 'o-3': 500 } });
    expect(done).toBeInstanceOf(Error);
    expect(asked).toHaveLength(3);
  });

  it('keeps those behind it from nothing', async () => {
    const contracts = { 2: part(refusal(7017, 'gesperrt')), 3: sent, 5: part(position(10), 'x'), 6: sent };
    const orders = ['1', '2', '3', '4', '5', '6'].map((number) => order(number));
    const { done, fulfilled } = await run({ orders, contracts });
    expect(done).toMatchObject({ unanswered: 4, fulfilments: 2 });
    expect(fulfilled.map(({ orderId }) => orderId)).toEqual(['o-3', 'o-6']);
  });

  it('ends the run after three in a row', async () => {
    const { done, asked } = await run({ orders: ['1', '2', '3', '4'].map((number) => order(number)), contracts: { 4: sent } });
    expect(done).toBeInstanceOf(Error);
    expect(asked).toHaveLength(3);
  });

  it('is not asked for a list without an end', async () => {
    const endless = [part(position(10), '1'), part(position(11), '1')];
    const { done, asked } = await run({ orders: [order('1')], contracts: { 1: endless } });
    expect(asked).toHaveLength(2);
    expect(done).toMatchObject({ unanswered: 1 });
  });
});

describe('what the person already did in MÖVE', () => {
  it('ends the alarm on an order that is paid back, whatever quantity a cancelled position keeps', async () => {
    const orders = [order('1', { paymentState: 'refunded' })];
    const cancelled = await run({ orders, contracts: { 1: part(position(10, { status: 20, quantity: 0 })) } });
    expect(cancelled.done).not.toBeInstanceOf(Error);
    const open = await run({ orders, contracts: { 1: part(position(10, { quantity: 0 })) } });
    expect(open.done).toBeInstanceOf(Error);
  });

  it('hides no other report behind many of one kind', async () => {
    const gone = Array.from({ length: 50 }, (_, at) => order(String(100 + at), { paymentState: 'cancelled' }));
    const contracts = Object.fromEntries(gone.map(({ number }) => [number, part(position(10, SENT))]));
    const { messages } = await run({ orders: [...gone, order('900')], contracts: { ...contracts, 900: part(position(10, { status: 20 })) } });
    expect(messages.some((message) => message.includes('cancelled units'))).toBe(true);
  });
});
