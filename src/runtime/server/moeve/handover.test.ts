import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeFixed } from './codec';
import { AmetrasError, AmetrasValidationError } from './errors';
import { deliveryWeekOf, orderHashOf, paymentReferenceOf, planHandover, submitOrder } from './handover';
import { setMeansOfPaymentDummy } from './layouts';
import type { HandoverOrder, HandoverState, HandoverStore } from './handover-schema';
import { ametrasConfig } from '../lib/config';
import { moeveClientOf } from '../lib/moeve-client';

const settingsOf = (extra: Record<string, unknown> = {}) =>
  ametrasConfig({
    endpoint: 'https://moeve.gateway.test/soap',
    companyId: 1,
    dialogName: 'Laioutr',
    userName: 'WEBSHOP',
    defaultStoreKey: 10,
    currency: 'EUR',
    amountsWithDecimalPoint: false,
    transport: 'live',
    timeoutMs: 50,
    codeMappings: {
      salutation: { mr: '1', ms: '2' },
      country: { DE: 'D', AT: 'A' },
      meansOfPayment: { paypal: 'PP', invoice: 'RE', klarna: 'KL' },
      deliveryCode: { delivery: 'S', pickup: 'Z' },
      typeOfDeliveryKey: { standard: '1', pickup: '4' },
      position: { priceCode: '3', planningCode: 'L', code1: 'K' },
    },
    shippingCostArticles: { freight: '9999999-90' },
    discountArticle: '9999999-95',
    paymentReferences: { paypal: { prefix: 'RefNr ' }, klarna: { lastChars: 25 } },
    stores: [
      { key: 501, name: 'Warehouse', kind: 'warehouse' },
      { key: 502, name: 'Showroom', kind: 'showroom', dispatchCode: 'H', dispatchNumber: 502 },
    ],
    ...extra,
  });

const address = {
  salutation: 'ms',
  firstName: 'Erika',
  lastName: 'Muster',
  street: 'Beispielweg 12',
  postalCode: '12345',
  city: 'Beispielstadt',
  countryCode: 'DE',
};

/** What the lines and shipping come to, in cents, so a fixture's total and payment always reconcile. */
const sumOf = (order: Pick<HandoverOrder, 'items' | 'shipping'>) =>
  order.items.reduce((sum, item) => {
    if (item.kind === 'discount') return sum + item.amount.amount;
    if (item.kind === 'voucher') return sum + item.price.amount;
    return sum + item.quantity * item.price.amount;
  }, order.shipping.costs?.amount ?? 0);

const orderOf = (patch: Partial<HandoverOrder> = {}): HandoverOrder => {
  const base: HandoverOrder = {
    externalOrderNumber: 'LA-1001',
    placedAt: '2026-12-03T08:15:30Z',
    storeKey: 10,
    email: 'erika@example.test',
    customer: { kind: 'new', guest: true },
    billingAddress: address,
    items: [
      { kind: 'listed', variantId: '1000001-01', quantity: 1, price: { amount: 49900, currency: 'EUR' }, leadTimeDays: 5 },
      { kind: 'listed', variantId: '1000002-02', quantity: 2, price: { amount: 1999, currency: 'EUR' } },
    ],
    total: { amount: 0, currency: 'EUR' },
    shipping: { method: 'freight', costs: { amount: 1000, currency: 'EUR' } },
    payment: { meansOfPayment: 'invoice', amount: { amount: 0, currency: 'EUR' } },
    deliveryCode: 'delivery',
    typeOfDeliveryKey: 'standard',
    ...patch,
  };
  const total = patch.total ?? { amount: sumOf(base), currency: 'EUR' };
  return { ...base, total, payment: patch.payment ?? { ...base.payment, amount: total } };
};

/** 49900 + 2 × 1999 + 1000 shipping. */
const TOTAL = 54898;

const memoryStore = (initial: Record<string, HandoverState> = {}) => {
  const states = new Map(Object.entries(initial));
  const store: HandoverStore = {
    get: async (key) => states.get(key),
    set: async (key, state) => {
      states.set(key, structuredClone(state));
    },
  };
  return { store, states };
};

const envelope = (op: string, part: string, inner = '') =>
  `<?xml version="1.0" ?><S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/">` +
  `<S:Body><ns2:${op}Response xmlns:ns2="http://server.soap.moeve.ametras.com/"><${part}>${inner}</${part}></ns2:${op}Response></S:Body></S:Envelope>`;

const refusal = (op: string, part: string, code: number) =>
  envelope(op, part, `<exception><code>${code}</code><message>refused</message></exception>`);

const ANSWERS: Record<string, string> = {
  fetchSessionId: envelope(
    'fetchSessionId',
    'fetchSessionId_out',
    '<outputFetchSessionId><sessionId>S-1</sessionId></outputFetchSessionId>'
  ),
  createCustomer: envelope(
    'createCustomer',
    'createCustomer_out',
    '<outputCreateCustomer><numberOfCustomer>4711</numberOfCustomer></outputCreateCustomer>'
  ),
  createSalesContractHeadExt01002: envelope(
    'createSalesContractHeadExt01002',
    'createSalesContractHeadExt01002_out',
    '<outputCreateSalesContractHeadExt01002><numberOfSalesContract>900123</numberOfSalesContract><typeOfSalesContract>1</typeOfSalesContract></outputCreateSalesContractHeadExt01002>'
  ),
  createAddressOfDelivery: envelope(
    'createAddressOfDelivery',
    'createAddressOfDelivery',
    '<outputCreateAddressOfDelivery><success>J</success></outputCreateAddressOfDelivery>'
  ),
  createSalesContractPositionExt01: envelope('createSalesContractPositionExt01', 'createSalesContractPositionExt01_out'),
  createSalesContractPositionCatalog002: envelope('createSalesContractPositionCatalog002', 'createSalesContractPositionCatalog002_out'),
  setMeansOfPayment: envelope('setMeansOfPayment', 'setMeansOfPayment_out'),
  checkSalesContractHead: envelope(
    'checkSalesContractHead',
    'checkSalesContractHead_out',
    '<outputCheckSalesContractHead><numberOfCustomer>4711</numberOfCustomer></outputCheckSalesContractHead>'
  ),
  fetchTenPositionsOfSalesContract002: refusal('fetchTenPositionsOfSalesContract002', 'fetchTenPositionsOfSalesContract002_out', 18),
  createCoupon: envelope('createCoupon', 'createCoupon_out'),
};

interface Sent {
  op: string;
  body: string;
}

const sent: Sent[] = [];

/** Routes each request by its operation element; a test overrides the answers it cares about, in call order. */
const mockMoeve = (overrides: Record<string, string | string[]> = {}) => {
  const queues: Record<string, string[]> = Object.fromEntries(
    Object.entries({ ...ANSWERS, ...overrides }).map(([op, answer]) => [op, [answer].flat()])
  );
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const body = String(init?.body);
    const op = /<ser:(\w+)>/.exec(body)?.[1] ?? '';
    sent.push({ op, body });
    const queue = queues[op];
    if (!queue?.length) throw new Error(`unexpected call to ${op}`);
    const answer = queue.length > 1 ? queue.shift()! : queue[0]!;
    return new Response(answer, { status: 200 });
  });
};

const operations = () => sent.map((each) => each.op).filter((op) => op !== 'fetchSessionId');
const bodiesOf = (op: string) => sent.filter((each) => each.op === op).map((each) => each.body);
const field = (body: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(body)?.[1];

const positionRow = (positionNumber: number) =>
  `<outputFetchTenPositionsOfSalesContract002List><positionNumber>${positionNumber}</positionNumber></outputFetchTenPositionsOfSalesContract002List>`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T09:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  sent.length = 0;
});

describe('submitOrder', () => {
  it('creates customer, head, delivery address, positions, payment and check, in that order', async () => {
    mockMoeve();
    const { store, states } = memoryStore();
    const settings = settingsOf();
    const order = orderOf({
      deliveryAddress: { ...address, firstName: 'Max', street: 'Lieferweg 3' },
      items: [
        { kind: 'listed', variantId: '1000001-01', quantity: 1, price: { amount: 49900, currency: 'EUR' } },
        {
          kind: 'catalog',
          variantId: '8000000-01',
          titles: ['Corner sofa', 'Fabric grey'],
          quantity: 1,
          price: { amount: 99900, currency: 'EUR' },
        },
      ],
    });

    const result = await submitOrder(moeveClientOf(settings), order, store, settings);

    expect(result).toEqual({ salesContractNumber: 900123, resumed: false });
    expect(operations()).toEqual([
      'createCustomer',
      'createSalesContractHeadExt01002',
      'createAddressOfDelivery',
      'createSalesContractPositionExt01',
      'createSalesContractPositionCatalog002',
      'createSalesContractPositionExt01',
      'setMeansOfPayment',
      'checkSalesContractHead',
    ]);
    expect(states.get('LA-1001')).toMatchObject({ step: 'done', salesContractNumber: 900123, customerNumber: 4711 });
  });

  it('writes the customer, the head and the delivery address from the order', async () => {
    mockMoeve();
    const settings = settingsOf();
    await submitOrder(
      moeveClientOf(settings),
      orderOf({
        billingAddress: { ...address, title: 'Dr.', company: 'Muster GmbH', phone: '+49 30 1234567', additionalLines: ['Haus B'] },
        deliveryAddress: { ...address, salutation: 'mr', firstName: 'Max', street: 'Lieferweg 3', countryCode: 'AT' },
        customerCardNumber: '12345678901234567',
      }),
      memoryStore().store,
      settings
    );

    const [customer] = bodiesOf('createCustomer');
    expect(field(customer!, 'surnameOfCustomer')).toBe('Muster');
    expect(field(customer!, 'salutationCode')).toBe('2');
    expect(field(customer!, 'EMail')).toBe('erika@example.test');
    expect(field(customer!, 'dummy')?.[40]).toBe('J');

    const [head] = bodiesOf('createSalesContractHeadExt01002');
    expect(field(head!, 'numberOfCustomer')).toBe('4711');
    expect(field(head!, 'storeKey')).toBe('10');
    expect(field(head!, 'dateOfSalesContract')).toBe('20261203');
    expect(field(head!, 'timeOfSalesContract')).toBe('91530');
    // Five working days from Thursday 3 December is Thursday 10 December, ISO week 50.
    expect(field(head!, 'deliveryDate')).toBe('20260050');
    expect(field(head!, 'deliveryCode')).toBe('S');
    expect(field(head!, 'invoiceAmount')).toBe('54898');
    expect(field(head!, 'countryCode')).toBe('D');
    expect(field(head!, 'title')).toBe('Dr.');
    expect(field(head!, 'additionalNameOfInvoice')).toBe('Muster GmbH');
    expect(field(head!, 'additionalNotice')).toBe('Haus B');
    expect(field(head!, 'privatePhone')).toBe('+49 30 1234567');
    expect(field(head!, 'typeOfInformation')).toBe('1');
    expect(field(head!, 'customerCardNumber')).toBe('12345678901234567');
    expect(field(head!, 'numberOfPlaceOfDispatch')).toBe('0');
    expect(head).not.toContain('<codeOfPlaceOfDispatch>');

    const [delivery] = bodiesOf('createAddressOfDelivery');
    expect(field(delivery!, 'numberOfSalesContract')).toBe('900123');
    expect(field(delivery!, 'typeOfSalesContract')).toBe('1');
    expect(field(delivery!, 'prenameOfDelivery')).toBe('Max');
    expect(field(delivery!, 'salutationCode')).toBe('1');
    expect(field(delivery!, 'countryCode')).toBe('A');
  });

  it('books an existing customer without creating one', async () => {
    mockMoeve();
    const settings = settingsOf();
    await submitOrder(
      moeveClientOf(settings),
      orderOf({ customer: { kind: 'existing', customerNumber: 815 } }),
      memoryStore().store,
      settings
    );

    expect(operations()).not.toContain('createCustomer');
    expect(field(bodiesOf('createSalesContractHeadExt01002')[0]!, 'numberOfCustomer')).toBe('815');
  });

  it('numbers positions in tens, books the shipping costs last and marks that call *LAST', async () => {
    mockMoeve();
    const settings = settingsOf();
    await submitOrder(moeveClientOf(settings), orderOf(), memoryStore().store, settings);

    const positions = bodiesOf('createSalesContractPositionExt01');
    expect(positions.map((body) => field(body, 'positionNumber'))).toEqual(['10', '20', '30']);
    expect(positions.map((body) => field(body, 'itemNumber'))).toEqual(['1000001', '1000002', '9999999']);
    expect(positions.map((body) => field(body, 'itemVersion'))).toEqual(['1', '2', '90']);
    expect(positions.map((body) => field(body, 'quantity'))).toEqual(['100', '200', '100']);
    expect(positions.map((body) => field(body, 'unitPrice'))).toEqual(['49900', '1999', '1000']);
    expect(positions.map((body) => field(body, 'priceCode'))).toEqual(['3', '3', '1']);
    expect(positions.map((body) => field(body, 'planningCode'))).toEqual(['L', 'L', undefined]);
    expect(positions.map((body) => field(body, 'code1'))).toEqual(['K', 'K', undefined]);
    expect(positions.map((body) => field(body, 'typeOfSalesContract'))).toEqual(['1', '1', '1']);
    expect(positions.map((body) => field(body, 'loopId'))).toEqual([undefined, undefined, '*LAST']);
  });

  it('marks the last item *LAST when there are no shipping costs', async () => {
    mockMoeve();
    const settings = settingsOf();
    await submitOrder(
      moeveClientOf(settings),
      orderOf({ shipping: { method: 'freight', costs: { amount: 0, currency: 'EUR' } } }),
      memoryStore().store,
      settings
    );

    const positions = bodiesOf('createSalesContractPositionExt01');
    expect(positions.map((body) => field(body, 'positionNumber'))).toEqual(['10', '20']);
    expect(positions.map((body) => field(body, 'loopId'))).toEqual([undefined, '*LAST']);
  });

  it('sets the means of payment with the external order number in the Dummy', async () => {
    mockMoeve();
    const settings = settingsOf();
    await submitOrder(
      moeveClientOf(settings),
      orderOf({
        payment: {
          meansOfPayment: 'paypal',
          amount: { amount: TOTAL, currency: 'EUR' },
          transactionReference: 'PAYID-ABC123',
          deposit: { amount: { amount: 10000, currency: 'EUR' }, date: '2026-12-10' },
        },
      }),
      memoryStore().store,
      settings
    );

    const [payment] = bodiesOf('setMeansOfPayment');
    expect(field(payment!, 'meansOfPayment')).toBe('PP');
    expect(field(payment!, 'amount')).toBe('54898');
    expect(field(payment!, 'numberOfCustomer')).toBe('4711');
    expect(field(payment!, 'numberOfSalesContract')).toBe('900123');
    expect(field(payment!, 'additionalInformation')).toBe('RefNr PAYID-ABC123');
    const dummy = field(payment!, 'dummy')!;
    expect(dummy.indexOf('LA-1001')).toBe(54);
    expect(decodeFixed(setMeansOfPaymentDummy, dummy)).toMatchObject({
      externalOrderNumber: 'LA-1001',
      agreedDeposit: '000010000',
      depositDate: '20261210',
    });
  });

  it('writes the Klarna reservation into the Dummy', async () => {
    mockMoeve();
    const settings = settingsOf();
    await submitOrder(
      moeveClientOf(settings),
      orderOf({
        payment: {
          meansOfPayment: 'klarna',
          amount: { amount: TOTAL, currency: 'EUR' },
          transactionReference: 'klarna-order-00000-1111-2222-3333-4444',
          klarna: { reservation: 'RES-42', paymentTerm: 'R' },
        },
      }),
      memoryStore().store,
      settings
    );

    const [payment] = bodiesOf('setMeansOfPayment');
    expect(field(payment!, 'additionalInformation')).toBe('00000-1111-2222-3333-4444');
    expect(decodeFixed(setMeansOfPaymentDummy, field(payment!, 'dummy')!)).toMatchObject({
      klarnaReservation: 'RES-42',
      klarnaPaymentTerm: 'R',
    });
  });

  it.each([
    ['the default place of dispatch for a store without its own', '501', 'L', '1'],
    ['the place of dispatch of the pickup store', '502', 'H', '502'],
  ])('books a pickup at %s', async (_name, pickupLocationId, code, number) => {
    mockMoeve();
    const settings = settingsOf();
    await submitOrder(
      moeveClientOf(settings),
      orderOf({ pickupLocationId, deliveryCode: 'pickup', typeOfDeliveryKey: 'pickup' }),
      memoryStore().store,
      settings
    );

    const [head] = bodiesOf('createSalesContractHeadExt01002');
    expect(field(head!, 'codeOfPlaceOfDispatch')).toBe(code);
    expect(field(head!, 'numberOfPlaceOfDispatch')).toBe(number);
    expect(field(head!, 'deliveryCode')).toBe('Z');
  });

  it('passes every text through the MÖVE character set', async () => {
    mockMoeve();
    const settings = settingsOf();
    await submitOrder(
      moeveClientOf(settings),
      orderOf({ billingAddress: { ...address, firstName: 'Łukasz', lastName: 'Müller', street: 'Straße „Am Ring“ 1' } }),
      memoryStore().store,
      settings
    );

    const [head] = bodiesOf('createSalesContractHeadExt01002');
    expect(field(head!, 'prenameOfInvoice')).toBe('Lukasz');
    expect(field(head!, 'surnameOfInvoice')).toBe('Müller');
    expect(field(head!, 'street')).toBe('Straße "Am Ring" 1');
  });

  it('issues a sold voucher after the check, once', async () => {
    mockMoeve();
    const { store, states } = memoryStore();
    const settings = settingsOf();
    const order = orderOf({
      items: [
        {
          kind: 'voucher',
          variantId: '7000000-01',
          price: { amount: 5000, currency: 'EUR' },
          couponNumber: 880100,
          pin: 'GIFT-1',
          validUntil: '2029-12-31',
        },
      ],
      shipping: { method: 'freight' },
    });

    await submitOrder(moeveClientOf(settings), order, store, settings);

    expect(operations().slice(-2)).toEqual(['checkSalesContractHead', 'createCoupon']);
    const [coupon] = bodiesOf('createCoupon');
    expect(field(coupon!, 'couponNumber')).toBe('880100');
    expect(field(coupon!, 'couponAmount')).toBe('5000');
    expect(field(coupon!, 'numberOfCustomer')).toBe('4711');
    expect(field(bodiesOf('createSalesContractPositionExt01')[0]!, 'itemNumber')).toBe('7000000');
    expect(states.get('LA-1001')).toMatchObject({ step: 'done', issuedCoupons: [880100] });
  });

  it('books a promotion as a position of the discount article', async () => {
    mockMoeve();
    const settings = settingsOf();
    await submitOrder(
      moeveClientOf(settings),
      orderOf({
        items: [
          { kind: 'listed', variantId: '1000001-01', quantity: 1, price: { amount: 49900, currency: 'EUR' } },
          { kind: 'discount', amount: { amount: -5000, currency: 'EUR' } },
        ],
        shipping: { method: 'freight' },
      }),
      memoryStore().store,
      settings
    );

    const [, discount] = bodiesOf('createSalesContractPositionExt01');
    expect(field(discount!, 'itemNumber')).toBe('9999999');
    expect(field(discount!, 'itemVersion')).toBe('95');
    expect(field(discount!, 'unitPrice')).toBe('-5000');
    expect(field(discount!, 'loopId')).toBe('*LAST');
  });
});

describe('submitOrder: resume', () => {
  it('leaves the state at positions when a later step fails, and resumes there without a second head', async () => {
    mockMoeve({
      createSalesContractPositionExt01: [
        envelope('createSalesContractPositionExt01', 'createSalesContractPositionExt01_out'),
        refusal('createSalesContractPositionExt01', 'createSalesContractPositionExt01_out', 4711),
      ],
    });
    const { store, states } = memoryStore();
    const settings = settingsOf();

    await expect(submitOrder(moeveClientOf(settings), orderOf(), store, settings)).rejects.toThrow(AmetrasError);
    expect(states.get('LA-1001')).toMatchObject({ step: 'positions', salesContractNumber: 900123, customerNumber: 4711 });

    vi.restoreAllMocks();
    sent.length = 0;
    mockMoeve({
      fetchTenPositionsOfSalesContract002: envelope(
        'fetchTenPositionsOfSalesContract002',
        'fetchTenPositionsOfSalesContract002_out',
        positionRow(10)
      ),
    });

    const result = await submitOrder(moeveClientOf(settings), orderOf(), store, settings);

    expect(result).toEqual({ salesContractNumber: 900123, resumed: true });
    expect(operations()).toEqual([
      'fetchTenPositionsOfSalesContract002',
      'createSalesContractPositionExt01',
      'createSalesContractPositionExt01',
      'setMeansOfPayment',
      'checkSalesContractHead',
    ]);
    const positions = bodiesOf('createSalesContractPositionExt01');
    expect(positions.map((body) => field(body, 'positionNumber'))).toEqual(['20', '30']);
    expect(positions.map((body) => field(body, 'loopId'))).toEqual([undefined, '*LAST']);
    expect(field(bodiesOf('fetchTenPositionsOfSalesContract002')[0]!, 'numberOfSalesContract')).toBe('900123');
  });

  it('answers a completed handover from the store without calling MÖVE', async () => {
    const fetch = mockMoeve();
    const { store } = memoryStore({
      'LA-1001': {
        step: 'done',
        customerNumber: 4711,
        salesContractNumber: 900123,
        typeOfSalesContract: 1,
        orderHash: await orderHashOf(orderOf()),
      },
    });
    const settings = settingsOf();

    await expect(submitOrder(moeveClientOf(settings), orderOf(), store, settings)).resolves.toEqual({
      salesContractNumber: 900123,
      resumed: true,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('collects stock and article failures of all positions into one error and resumes at them', async () => {
    mockMoeve({
      createSalesContractPositionExt01: [
        refusal('createSalesContractPositionExt01', 'createSalesContractPositionExt01_out', 7030),
        refusal('createSalesContractPositionExt01', 'createSalesContractPositionExt01_out', 7013),
        envelope('createSalesContractPositionExt01', 'createSalesContractPositionExt01_out'),
      ],
    });
    const { store, states } = memoryStore();
    const settings = settingsOf();

    const error = await submitOrder(moeveClientOf(settings), orderOf(), store, settings).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AmetrasError);
    expect((error as AmetrasError).code).toBe(7030);
    expect((error as Error).message).toContain('10 (1000001-01, code 7030)');
    expect((error as Error).message).toContain('20 (1000002-02, code 7013)');
    expect(bodiesOf('createSalesContractPositionExt01')).toHaveLength(3);
    expect(operations()).not.toContain('setMeansOfPayment');
    expect(states.get('LA-1001')).toMatchObject({
      step: 'positions',
      failedPositions: [
        { positionNumber: 10, variantId: '1000001-01', code: 7030 },
        { positionNumber: 20, variantId: '1000002-02', code: 7013 },
      ],
    });

    vi.restoreAllMocks();
    sent.length = 0;
    mockMoeve({
      fetchTenPositionsOfSalesContract002: envelope(
        'fetchTenPositionsOfSalesContract002',
        'fetchTenPositionsOfSalesContract002_out',
        positionRow(30)
      ),
    });
    await submitOrder(moeveClientOf(settings), orderOf(), store, settings);

    const positions = bodiesOf('createSalesContractPositionExt01');
    expect(positions.map((body) => field(body, 'positionNumber'))).toEqual(['10', '20']);
    expect(positions.map((body) => field(body, 'loopId'))).toEqual([undefined, '*LAST']);
    expect(states.get('LA-1001')).toMatchObject({ step: 'done' });
    expect(states.get('LA-1001')).not.toHaveProperty('failedPositions');
  });

  it('refuses a stored state it cannot read', async () => {
    const fetch = mockMoeve();
    const { store } = memoryStore({ 'LA-1001': { step: 'somewhere' } as unknown as HandoverState });
    const settings = settingsOf();

    await expect(submitOrder(moeveClientOf(settings), orderOf(), store, settings)).rejects.toThrow(AmetrasValidationError);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('submitOrder: validation before any call', () => {
  const rejects = async (order: unknown, field: string, settings = settingsOf()) => {
    const fetch = mockMoeve();
    const { store, states } = memoryStore();
    const error = await submitOrder(moeveClientOf(settings), order as HandoverOrder, store, settings).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AmetrasValidationError);
    expect((error as AmetrasValidationError).field).toBe(field);
    expect(fetch).not.toHaveBeenCalled();
    expect(states.size).toBe(0);
  };

  it('refuses a missing mandatory field of the configured operations', async () => {
    await rejects(
      orderOf(),
      'createSalesContractHeadExt01002.privatePhone',
      settingsOf({ mandatoryFields: { createSalesContractHeadExt01002: ['privatePhone'] } })
    );
    await rejects(
      orderOf(),
      'createCustomer.customer.dateOfBirth',
      settingsOf({ mandatoryFields: { createCustomer: ['customer.dateOfBirth'] } })
    );
  });

  it('accepts a mandatory field the order fills', async () => {
    mockMoeve();
    const settings = settingsOf({ mandatoryFields: { createCustomer: ['customer.dateOfBirth'] } });
    await expect(
      submitOrder(
        moeveClientOf(settings),
        orderOf({ customer: { kind: 'new', guest: false, dateOfBirth: '1980-05-17' } }),
        memoryStore().store,
        settings
      )
    ).resolves.toMatchObject({ salesContractNumber: 900123 });
    expect(field(bodiesOf('createCustomer')[0]!, 'dateOfBirth')).toBe('19800517');
    expect(field(bodiesOf('createCustomer')[0]!, 'dummy')?.[40]).toBe('N');
  });

  it('refuses a payment reference over the 25 characters MÖVE stores, once its rule is applied', async () => {
    const paypal = (transactionReference: string) =>
      orderOf({ payment: { meansOfPayment: 'paypal', amount: { amount: TOTAL, currency: 'EUR' }, transactionReference } });
    // `RefNr ` and 20 characters come to 26.
    await rejects(paypal('PAYID-12345678901234'), 'payment.transactionReference');
    await rejects(
      orderOf({ payment: { meansOfPayment: 'invoice', amount: { amount: TOTAL, currency: 'EUR' }, transactionReference: 'R'.repeat(26) } }),
      'payment.transactionReference'
    );
  });

  it('writes a payment reference of exactly 25 characters', async () => {
    mockMoeve();
    const settings = settingsOf();
    const order = orderOf({
      payment: { meansOfPayment: 'paypal', amount: { amount: TOTAL, currency: 'EUR' }, transactionReference: 'PAYID-1234567890123' },
    });
    await submitOrder(moeveClientOf(settings), order, memoryStore().store, settings);
    expect(field(bodiesOf('setMeansOfPayment')[0]!, 'additionalInformation')).toBe('RefNr PAYID-1234567890123');
  });

  it('refuses a street over 30 characters', async () => {
    await rejects(orderOf({ billingAddress: { ...address, street: 'x'.repeat(31) } }), 'billingAddress.street');
    await rejects(orderOf({ deliveryAddress: { ...address, street: 'y'.repeat(31) } }), 'deliveryAddress.street');
  });

  it.each([
    ['a surname over 30 characters', { billingAddress: { ...address, lastName: 'x'.repeat(31) } }, 'billingAddress.lastName'],
    ['a postcode over 7 characters', { billingAddress: { ...address, postalCode: '12345678' } }, 'billingAddress.postalCode'],
    ['a title over 15 characters', { billingAddress: { ...address, title: 'x'.repeat(16) } }, 'billingAddress.title'],
    ['a phone number over 20 characters', { billingAddress: { ...address, phone: '1'.repeat(21) } }, 'billingAddress.phone'],
    ['an external order number over 35 characters', { externalOrderNumber: 'L'.repeat(36) }, 'externalOrderNumber'],
    ['a salutation without a mapping', { billingAddress: { ...address, salutation: 'diverse' } }, 'billingAddress.salutation'],
    ['a country without a mapping', { billingAddress: { ...address, countryCode: 'FR' } }, 'billingAddress.countryCode'],
    [
      'a means of payment without a mapping',
      { payment: { meansOfPayment: 'cash', amount: { amount: TOTAL, currency: 'EUR' } } },
      'payment.meansOfPayment',
    ],
    ['a delivery code without a mapping', { deliveryCode: 'express' }, 'deliveryCode'],
    ['a type of delivery without a mapping', { typeOfDeliveryKey: 'express' }, 'typeOfDeliveryKey'],
    [
      'a variant id that is not a MÖVE article id',
      { items: [{ kind: 'listed', variantId: '100001-1', quantity: 1, price: { amount: 100, currency: 'EUR' } }] },
      'items.0.variantId',
    ],
    [
      'a shipping method without a shipping-cost article',
      { shipping: { method: 'parcel', costs: { amount: 500, currency: 'EUR' } } },
      'shipping.method',
    ],
    ['a pickup location that is not a store', { pickupLocationId: '999' }, 'pickupLocationId'],
    ['an amount in another currency', { total: { amount: TOTAL, currency: 'CHF' } }, 'total'],
    ['an email address MÖVE cannot carry as it is', { email: 'łukasz@example.test' }, 'email'],
    ['a customer card number of 18 digits', { customerCardNumber: '1'.repeat(18) }, 'customerCardNumber'],
    ['an order without items', { items: [] }, 'items'],
    [
      'a total below 0',
      {
        items: [
          { kind: 'listed', variantId: '1000001-01', quantity: 1, price: { amount: 1000, currency: 'EUR' } },
          { kind: 'discount', amount: { amount: -2000, currency: 'EUR' } },
        ],
        shipping: { method: 'freight' },
      },
      'total',
    ],
    [
      'a payment below 0',
      {
        payment: {
          meansOfPayment: 'invoice',
          amount: { amount: -1, currency: 'EUR' },
          deposit: { amount: { amount: 100, currency: 'EUR' }, date: '2026-12-10' },
        },
      },
      'payment.amount',
    ],
    [
      'a voucher worth nothing',
      {
        items: [
          {
            kind: 'voucher',
            variantId: '7000000-01',
            price: { amount: 0, currency: 'EUR' },
            couponNumber: 880100,
            validUntil: '2029-12-31',
          },
        ],
        shipping: { method: 'freight' },
      },
      'items.0.price',
    ],
    [
      'a voucher description MÖVE would write with question marks',
      {
        items: [
          {
            kind: 'voucher',
            variantId: '7000000-01',
            price: { amount: 5000, currency: 'EUR' },
            couponNumber: 880100,
            validUntil: '2029-12-31',
            description: 'Gutschein ★',
          },
        ],
        shipping: { method: 'freight' },
      },
      'items.0.description',
    ],
    ['a total other than what the lines and shipping come to', { total: { amount: TOTAL + 1, currency: 'EUR' } }, 'total'],
    [
      'a payment other than the total without a deposit',
      { payment: { meansOfPayment: 'invoice', amount: { amount: TOTAL - 1, currency: 'EUR' } } },
      'payment.amount',
    ],
    [
      'a deposit above the payment',
      {
        payment: {
          meansOfPayment: 'invoice',
          amount: { amount: 10000, currency: 'EUR' },
          deposit: { amount: { amount: 20000, currency: 'EUR' }, date: '2026-12-10' },
        },
      },
      'payment.deposit.amount',
    ],
    [
      'a payment above the total with a deposit',
      {
        payment: {
          meansOfPayment: 'invoice',
          amount: { amount: TOTAL + 1, currency: 'EUR' },
          deposit: { amount: { amount: 10000, currency: 'EUR' }, date: '2026-12-10' },
        },
      },
      'payment.amount',
    ],
    ['shipping costs in another currency', { shipping: { method: 'freight', costs: { amount: 0, currency: 'CHF' } } }, 'shipping.costs'],
    ['a name in a script MÖVE cannot write', { billingAddress: { ...address, firstName: 'Иван' } }, 'billingAddress.firstName'],
    [
      'a transaction reference MÖVE cannot write as it is',
      { payment: { meansOfPayment: 'paypal', amount: { amount: TOTAL, currency: 'EUR' }, transactionReference: 'PAYID-Ж1' } },
      'payment.transactionReference',
    ],
    [
      'a Klarna reservation MÖVE cannot write as it is',
      { payment: { meansOfPayment: 'klarna', amount: { amount: TOTAL, currency: 'EUR' }, klarna: { reservation: 'RES-“42”' } } },
      'payment.klarna.reservation',
    ],
  ])('refuses %s', async (_name, patch, name) => {
    await rejects(orderOf(patch as Partial<HandoverOrder>), name);
  });

  it('refuses a promotion line without a discount article', async () => {
    await rejects(
      orderOf({ items: [{ kind: 'discount', amount: { amount: -500, currency: 'EUR' } }] }),
      'items.0',
      settingsOf({ discountArticle: undefined })
    );
  });

  it('refuses positions without a price code', async () => {
    await rejects(
      orderOf(),
      'codeMappings.position.priceCode',
      settingsOf({ codeMappings: { ...settingsOf().codeMappings, position: {} } })
    );
  });

  it('refuses a deposit when amounts carry a decimal point, since the Dummy holds digits only', async () => {
    await rejects(
      orderOf({
        payment: {
          meansOfPayment: 'invoice',
          amount: { amount: TOTAL, currency: 'EUR' },
          deposit: { amount: { amount: 10000, currency: 'EUR' }, date: '2026-12-10' },
        },
      }),
      'payment.deposit.amount',
      settingsOf({ amountsWithDecimalPoint: true })
    );
  });
});

describe('planHandover', () => {
  const ref = { numberOfCustomer: 4711, numberOfSalesContract: 900123, typeOfSalesContract: 1 };
  const today = new Date('2026-12-03T00:00:00Z');

  it('takes the price code of the shipping method over the position default', () => {
    const plan = planHandover(orderOf(), settingsOf({ priceCodeByShippingMethod: { freight: '7' } }), today);
    expect(plan.positions.map((position) => position.positionNumber)).toEqual([10, 20, 30]);
    const [first, , shippingCosts] = plan.positions.map((position) => position.input(ref));
    expect(first).toMatchObject({ priceCode: '7', itemNumber: 1000001, itemVersion: 1, numberOfSalesContract: 900123 });
    expect(shippingCosts).toMatchObject({ priceCode: '1', itemNumber: 9999999, itemVersion: 90 });
  });

  it('books shipping costs with the configured price code', () => {
    const plan = planHandover(orderOf(), settingsOf({ shippingPriceCode: '2' }), today);
    expect(plan.positions.at(-1)?.input(ref)).toMatchObject({ priceCode: '2' });
  });

  it('writes the titles of a catalogue position as its descriptions', () => {
    const plan = planHandover(
      orderOf({
        items: [
          {
            kind: 'catalog',
            variantId: '8000000-01',
            titles: ['Corner sofa', 'Fabric grey'],
            quantity: 2,
            price: { amount: 99900, currency: 'EUR' },
          },
        ],
      }),
      settingsOf(),
      today
    );
    const [catalog] = plan.positions;
    expect(catalog?.operation).toBe('createSalesContractPositionCatalog002');
    expect(catalog?.input(ref)).toMatchObject({
      itemNumber: 8000000,
      itemVersion: 1,
      positionNumber: 10,
      priceCode: '3',
      typeOfDeliveryKey: 1,
      inputCreateSalesContractPositionCatalogStruct002: [
        { itemDescription1: 'Corner sofa', itemDescription2: 'Fabric grey', quantity: '200', unitPrice: '99900' },
      ],
    });
  });

  it('writes amounts and quantities with a decimal point when the retailer sets it', () => {
    const plan = planHandover(orderOf(), settingsOf({ amountsWithDecimalPoint: true }), today);
    expect(plan.positions[1]?.input(ref)).toMatchObject({ quantity: '2.00', unitPrice: '19.99' });
    expect(plan.head(ref)).toMatchObject({ invoiceAmount: '548.98' });
  });
});

describe('deliveryWeekOf', () => {
  it('is the current ISO week without any lead time', () => {
    expect(deliveryWeekOf(new Date('2026-12-03T00:00:00Z'), [])).toBe(20260049);
    expect(deliveryWeekOf(new Date('2026-12-05T00:00:00Z'), [0])).toBe(20260049);
  });

  it('adds the largest lead time in working days', () => {
    expect(deliveryWeekOf(new Date('2026-12-03T00:00:00Z'), [2, 5, 1])).toBe(20260050);
  });

  it('counts the ISO week-year across a year boundary', () => {
    // Monday 28 December 2026 plus five working days is Monday 4 January 2027, week 1 of 2027.
    expect(deliveryWeekOf(new Date('2026-12-28T00:00:00Z'), [5])).toBe(20270001);
    // Friday 1 January 2027 still belongs to week 53 of 2026.
    expect(deliveryWeekOf(new Date('2027-01-01T00:00:00Z'), [])).toBe(20260053);
    // Monday 29 December 2025 already belongs to week 1 of 2026.
    expect(deliveryWeekOf(new Date('2025-12-29T00:00:00Z'), [])).toBe(20260001);
  });
});

describe('paymentReferenceOf', () => {
  it('prefixes the reference', () => {
    expect(paymentReferenceOf('PAYID-1', { prefix: 'RefNr ' })).toBe('RefNr PAYID-1');
  });

  it('keeps only the last characters', () => {
    expect(paymentReferenceOf('abcdefghij', { lastChars: 4 })).toBe('ghij');
    expect(paymentReferenceOf('abc', { lastChars: 4 })).toBe('abc');
  });

  it('applies both, cutting before the prefix', () => {
    expect(paymentReferenceOf('abcdefghij', { prefix: 'K ', lastChars: 3 })).toBe('K hij');
  });

  it('sends the reference as it is without a rule, and nothing without a reference', () => {
    expect(paymentReferenceOf(' REF-9 ', undefined)).toBe('REF-9');
    expect(paymentReferenceOf(undefined, { prefix: 'RefNr ' })).toBeUndefined();
    expect(paymentReferenceOf('  ', { prefix: 'RefNr ' })).toBeUndefined();
  });
});

describe('submitOrder: money', () => {
  it('books an order whose discount brings the total to 0', async () => {
    mockMoeve();
    const settings = settingsOf();
    const order = orderOf({
      items: [
        { kind: 'listed', variantId: '1000001-01', quantity: 1, price: { amount: 1000, currency: 'EUR' } },
        { kind: 'discount', amount: { amount: -1000, currency: 'EUR' } },
      ],
      shipping: { method: 'freight' },
    });

    await expect(submitOrder(moeveClientOf(settings), order, memoryStore().store, settings)).resolves.toMatchObject({
      salesContractNumber: 900123,
    });
    expect(field(bodiesOf('setMeansOfPayment')[0]!, 'amount')).toBe('0');
  });

  it('books an order whose lines, discount and shipping come to its total', async () => {
    mockMoeve();
    const settings = settingsOf();
    const order = orderOf({
      items: [
        { kind: 'listed', variantId: '1000001-01', quantity: 2, price: { amount: 24950, currency: 'EUR' } },
        { kind: 'discount', amount: { amount: -5000, currency: 'EUR' } },
      ],
      shipping: { method: 'freight', costs: { amount: 1000, currency: 'EUR' } },
      total: { amount: 45900, currency: 'EUR' },
      payment: {
        meansOfPayment: 'invoice',
        amount: { amount: 30000, currency: 'EUR' },
        deposit: { amount: { amount: 10000, currency: 'EUR' }, date: '2026-12-10' },
      },
    });

    await expect(submitOrder(moeveClientOf(settings), order, memoryStore().store, settings)).resolves.toMatchObject({
      salesContractNumber: 900123,
    });
    expect(field(bodiesOf('createSalesContractHeadExt01002')[0]!, 'invoiceAmount')).toBe('45900');
    expect(field(bodiesOf('setMeansOfPayment')[0]!, 'amount')).toBe('30000');
  });
});

describe('submitOrder: interrupted steps', () => {
  /** A store whose process dies on the save that matches, after MÖVE has already answered the call before it. */
  const crashingStore = (crashOn: (state: HandoverState) => boolean) => {
    const memory = memoryStore();
    const store: HandoverStore = {
      get: memory.store.get,
      set: async (key, state) => {
        if (crashOn(state)) throw new Error('process died');
        await memory.store.set(key, state);
      },
    };
    return { ...memory, crashing: store };
  };

  it('stops a retry after the head was created but not saved, without calling MÖVE', async () => {
    mockMoeve();
    const settings = settingsOf();
    const { crashing, store, states } = crashingStore((state) => state.salesContractNumber !== undefined);

    await expect(submitOrder(moeveClientOf(settings), orderOf(), crashing, settings)).rejects.toThrow('process died');
    expect(states.get('LA-1001')).toMatchObject({ step: 'head', inFlight: 'head' });

    vi.restoreAllMocks();
    sent.length = 0;
    const fetch = mockMoeve();
    const error = await submitOrder(moeveClientOf(settings), orderOf(), store, settings).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AmetrasError);
    expect((error as Error).message).toMatch(/LA-1001.*createSalesContractHeadExt01002.*may already exist in MÖVE.*reconcile/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stops a retry after the means of payment was set but not saved, naming the sales contract', async () => {
    mockMoeve();
    const settings = settingsOf();
    const { crashing, store, states } = crashingStore((state) => state.step === 'check');

    await expect(submitOrder(moeveClientOf(settings), orderOf(), crashing, settings)).rejects.toThrow('process died');
    expect(states.get('LA-1001')).toMatchObject({ step: 'payment', inFlight: 'payment' });

    vi.restoreAllMocks();
    sent.length = 0;
    const fetch = mockMoeve();
    const error = await submitOrder(moeveClientOf(settings), orderOf(), store, settings).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AmetrasError);
    expect((error as Error).message).toMatch(/LA-1001.*setMeansOfPayment.*900123.*reconcile/);
    expect((error as Error).message).toMatch(
      /if MÖVE holds it, set step to check, and remove inFlight and inFlightCouponIndex; if it does not, remove them only/
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('marks a coupon in flight by its index', async () => {
    mockMoeve();
    const settings = settingsOf();
    const { crashing, states } = crashingStore((state) => (state.issuedCoupons ?? []).length > 0);
    const order = orderOf({
      items: [
        {
          kind: 'voucher',
          variantId: '7000000-01',
          price: { amount: 5000, currency: 'EUR' },
          couponNumber: 880100,
          validUntil: '2029-12-31',
        },
      ],
      shipping: { method: 'freight' },
    });

    await expect(submitOrder(moeveClientOf(settings), order, crashing, settings)).rejects.toThrow('process died');
    expect(states.get('LA-1001')).toMatchObject({ step: 'coupons', inFlight: 'coupons', inFlightCouponIndex: 0 });
  });

  it('clears the marker when MÖVE refuses the call, so a retry goes on', async () => {
    mockMoeve({
      createSalesContractHeadExt01002: [
        refusal('createSalesContractHeadExt01002', 'createSalesContractHeadExt01002_out', 4711),
        ANSWERS.createSalesContractHeadExt01002!,
      ],
    });
    const settings = settingsOf();
    const { store, states } = memoryStore();

    await expect(submitOrder(moeveClientOf(settings), orderOf(), store, settings)).rejects.toThrow(AmetrasError);
    expect(states.get('LA-1001')).toMatchObject({ step: 'head' });
    expect(states.get('LA-1001')).not.toHaveProperty('inFlight');

    sent.length = 0;
    await expect(submitOrder(moeveClientOf(settings), orderOf(), store, settings)).resolves.toEqual({
      salesContractNumber: 900123,
      resumed: true,
    });
    expect(operations()[0]).toBe('createSalesContractHeadExt01002');
  });

  it('keeps the marker when MÖVE refuses beside output, so a retry stops for reconciliation', async () => {
    const committed = ANSWERS.createSalesContractHeadExt01002!.replace(
      '</outputCreateSalesContractHeadExt01002>',
      '</outputCreateSalesContractHeadExt01002><exception><code>4711</code><message>warning</message></exception>'
    );
    mockMoeve({ createSalesContractHeadExt01002: committed });
    const settings = settingsOf();
    const { store, states } = memoryStore();

    await expect(submitOrder(moeveClientOf(settings), orderOf(), store, settings)).rejects.toMatchObject({ hadOutput: true });
    expect(states.get('LA-1001')).toMatchObject({ step: 'head', inFlight: 'head' });

    vi.restoreAllMocks();
    sent.length = 0;
    const fetch = mockMoeve();
    const error = await submitOrder(moeveClientOf(settings), orderOf(), store, settings).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AmetrasError);
    expect((error as Error).message).toMatch(/LA-1001.*createSalesContractHeadExt01002.*may already exist in MÖVE.*reconcile/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps the marker when MÖVE refuses the means of payment, whose answer cannot show whether it wrote', async () => {
    mockMoeve({ setMeansOfPayment: refusal('setMeansOfPayment', 'setMeansOfPayment_out', 4711) });
    const settings = settingsOf();
    const { store, states } = memoryStore();

    await expect(submitOrder(moeveClientOf(settings), orderOf(), store, settings)).rejects.toMatchObject({
      operation: 'setMeansOfPayment',
      hadOutput: undefined,
    });
    expect(states.get('LA-1001')).toMatchObject({ step: 'payment', inFlight: 'payment' });

    vi.restoreAllMocks();
    sent.length = 0;
    const fetch = mockMoeve();
    const error = await submitOrder(moeveClientOf(settings), orderOf(), store, settings).catch((caught: unknown) => caught);

    expect((error as Error).message).toMatch(/LA-1001.*setMeansOfPayment.*900123.*reconcile/);
    expect(fetch).not.toHaveBeenCalled();
  });

  // planHandover checks every input first, so this guards a client that someday refuses an input before sending it.
  it('keeps the marker when the client throws before it sends anything', async () => {
    const fetch = mockMoeve();
    const settings = settingsOf();
    const moeve = moeveClientOf(settings);
    const call = moeve.call.bind(moeve);
    vi.spyOn(moeve, 'call').mockImplementation(async (op, input, opts) => {
      if (op === 'createSalesContractHeadExt01002') throw new AmetrasValidationError('invoiceAmount', 'invoiceAmount is not a number');
      return call(op, input, opts);
    });
    const { store, states } = memoryStore();

    await expect(submitOrder(moeve, orderOf(), store, settings)).rejects.toThrow(AmetrasValidationError);

    expect(states.get('LA-1001')).toMatchObject({ step: 'head', inFlight: 'head' });
    expect(operations()).not.toContain('createSalesContractHeadExt01002');
    expect(fetch).toHaveBeenCalled();
  });

  it('refuses a retry whose order changed, before any call', async () => {
    mockMoeve({
      createSalesContractPositionExt01: [
        envelope('createSalesContractPositionExt01', 'createSalesContractPositionExt01_out'),
        refusal('createSalesContractPositionExt01', 'createSalesContractPositionExt01_out', 4711),
      ],
    });
    const settings = settingsOf();
    const { store } = memoryStore();
    await expect(submitOrder(moeveClientOf(settings), orderOf(), store, settings)).rejects.toThrow(AmetrasError);

    vi.restoreAllMocks();
    sent.length = 0;
    const fetch = mockMoeve();
    const changed = orderOf({
      items: [{ kind: 'listed', variantId: '1000003-01', quantity: 1, price: { amount: 49900, currency: 'EUR' } }],
    });
    const error = await submitOrder(moeveClientOf(settings), changed, store, settings).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AmetrasValidationError);
    expect((error as AmetrasValidationError).field).toBe('order');
    expect((error as Error).message).toContain('LA-1001');
    expect(fetch).not.toHaveBeenCalled();

    await expect(submitOrder(moeveClientOf(settings), orderOf(), store, settings)).resolves.toMatchObject({ resumed: true });
  });

  it('hashes the same order alike whatever the order of its keys', async () => {
    const order = orderOf();
    const reordered = Object.fromEntries(Object.entries(order).reverse()) as HandoverOrder;
    expect(await orderHashOf(reordered)).toBe(await orderHashOf(order));
    expect(await orderHashOf(orderOf({ email: 'other@example.test' }))).not.toBe(await orderHashOf(order));
  });
});

describe('submitOrder: text', () => {
  it('writes umlauts and other Latin-1 letters as they are', async () => {
    mockMoeve();
    const settings = settingsOf();
    const order = orderOf({
      billingAddress: { ...address, firstName: 'Zoë', lastName: 'Müller-Façade', city: 'Øresund' },
      payment: { meansOfPayment: 'paypal', amount: { amount: TOTAL, currency: 'EUR' }, transactionReference: 'PAYID-ÄÖÜ-ß' },
    });

    await submitOrder(moeveClientOf(settings), order, memoryStore().store, settings);

    const head = bodiesOf('createSalesContractHeadExt01002')[0]!;
    expect([field(head, 'prenameOfInvoice'), field(head, 'surnameOfInvoice'), field(head, 'nameOfPlace')]).toEqual([
      'Zoë',
      'Müller-Façade',
      'Øresund',
    ]);
    expect(field(bodiesOf('setMeansOfPayment')[0]!, 'additionalInformation')).toBe('RefNr PAYID-ÄÖÜ-ß');
  });

  it('refuses a catalogue title MÖVE would write with question marks', async () => {
    mockMoeve();
    const settings = settingsOf();
    const order = orderOf({
      items: [{ kind: 'catalog', variantId: '8000000-01', titles: ['Sofa ✓'], quantity: 1, price: { amount: 99900, currency: 'EUR' } }],
    });
    const error = await submitOrder(moeveClientOf(settings), order, memoryStore().store, settings).catch((caught: unknown) => caught);
    expect((error as AmetrasValidationError).field).toBe('items.0.titles.0');
  });
});
