import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMoeveClient } from './client';
import { AmetrasError, AmetrasTransportError } from './errors';
import type { MoeveClientConfig } from './client';

vi.mock('./fixtures/index', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./fixtures/index')>();
  return {
    moeveFixtures: {
      ...actual.moeveFixtures,
      fetchItem: { output: [{ numberOfStorehouseLocation: 3, availableStock: '2' }] },
      fetchTenSalesContracts: { output: [], exception: [{ code: 18, message: 'Keine Daten' }] },
      checkCoupon: { output: [], exception: [{ code: 7002, message: 'Falsches Passwort' }] },
    },
  };
});

const ENDPOINT = 'https://moeve.gateway.test/secret-path';

const config: MoeveClientConfig = {
  endpoint: ENDPOINT,
  companyId: 1,
  dialogName: 'Laioutr',
  userName: 'WEBSHOP',
  headers: { 'x-api-key': 'key-123' },
  timeoutMs: 50,
  transport: 'live',
};

const envelope = (op: string, part: string, inner: string) =>
  `<?xml version="1.0" ?><S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
  `<S:Body><ns2:${op}Response xmlns:ns2="http://server.soap.moeve.ametras.com/"><${part}>${inner}</${part}></ns2:${op}Response></S:Body></S:Envelope>`;

const sessionResponse = envelope(
  'fetchSessionId',
  'fetchSessionId_out',
  '<outputFetchSessionId><companyId>1</companyId><languageKey>1</languageKey><sessionId>S-1</sessionId></outputFetchSessionId>'
);

type Answer = string | Response | ((body: string) => string | Response);

const bodies: string[] = [];

/** Routes each request by the operation element in its body, so a test only answers what it calls. */
const mockMoeve = (answers: Record<string, Answer | Answer[]>) => {
  const queues: Record<string, Answer[]> = Object.fromEntries(
    Object.entries({ fetchSessionId: sessionResponse, ...answers }).map(([op, answer]) => [op, [answer].flat()])
  );
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const body = String(init?.body);
    bodies.push(body);
    const op = /<ser:(\w+)>/.exec(body)?.[1] ?? '';
    const queue = queues[op];
    if (!queue?.length) throw new Error(`unexpected call to ${op}`);
    const answer = queue.length > 1 ? queue.shift()! : queue[0]!;
    const value = typeof answer === 'function' ? answer(body) : answer;
    return typeof value === 'string' ? new Response(value, { status: 200 }) : value;
  });
};

const bodyOf = (op: string) => bodies.find((body) => body.includes(`<ser:${op}>`)) ?? '';

const fetchItemInput = { itemNumber: 1234567, itemVersion: 1, storeKey: 10 };

afterEach(() => {
  vi.restoreAllMocks();
  bodies.length = 0;
});

describe('createMoeveClient: request', () => {
  it('posts an rpc/literal envelope with the input and the session', async () => {
    const fetch = mockMoeve({ fetchItem: envelope('fetchItem', 'fetchItem_out', '') });
    await createMoeveClient(config).call('fetchItem', fetchItemInput);

    const body = bodyOf('fetchItem');
    expect(body).toContain('xmlns:ser="http://server.soap.moeve.ametras.com/"');
    expect(body).toContain('<ser:fetchItem><fetchItem_in><inputFetchItem>');
    expect(body).toContain('<itemNumber>1234567</itemNumber>');
    expect(body).toContain(
      '<session><companyId>1</companyId><dialogName>Laioutr</dialogName><sessionId>S-1</sessionId></session></fetchItem_in></ser:fetchItem>'
    );
    const [url, init] = fetch.mock.calls.at(-1)!;
    expect(url).toBe(ENDPOINT);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({
      'Content-Type': 'text/xml; charset=utf-8',
      SOAPAction: '""',
      'x-api-key': 'key-123',
    });
  });

  it('signs in as the configured user to get the session id', async () => {
    mockMoeve({ fetchItem: envelope('fetchItem', 'fetchItem_out', '') });
    await createMoeveClient(config).call('fetchItem', fetchItemInput);

    const body = bodyOf('fetchSessionId');
    expect(body).toContain('<inputFetchSessionId><userName>WEBSHOP</userName></inputFetchSessionId>');
    expect(body).not.toContain('<sessionId>');
  });

  it('uses the part and element names of the operation table, not a name pattern', async () => {
    mockMoeve({
      fetchPassword: envelope(
        'fetchPassword',
        'fetchPassword_out',
        '<outputFetchItem><internetPassword>x</internetPassword></outputFetchItem>'
      ),
    });
    const result = await createMoeveClient(config).call('fetchPassword', { numberOfCustomer: 5 });

    expect(bodyOf('fetchPassword')).toContain('<fetchPassword_in><inputFetchPassword><numberOfCustomer>5</numberOfCustomer>');
    expect(result.output).toEqual([{ internetPassword: 'x' }]);
  });

  it('escapes text for XML', async () => {
    mockMoeve({ checkMailLogin: envelope('checkMailLogin', 'checkMailLogin_out', '') });
    await createMoeveClient(config).call('checkMailLogin', { emailOfCustomer: 'a&b@<x>.de' }, { sessionId: false });

    expect(bodyOf('checkMailLogin')).toContain('<emailOfCustomer>a&amp;b@&lt;x&gt;.de</emailOfCustomer>');
  });

  it('repeats an element for each item of a list and nests structures', async () => {
    mockMoeve({ fetchItemStores: envelope('fetchItemStores', 'fetchItemStores_out', '') });
    await createMoeveClient(config).call('fetchItemStores', {
      inputStruct: [fetchItemInput, { ...fetchItemInput, itemNumber: 7654321 }],
    });

    expect(bodyOf('fetchItemStores')).toContain(
      '<inputFetchItemStores><inputStruct><itemNumber>1234567</itemNumber><itemVersion>1</itemVersion><storeKey>10</storeKey></inputStruct>' +
        '<inputStruct><itemNumber>7654321</itemNumber>'
    );
  });

  it('sends a session without a session id when asked to', async () => {
    const fetch = mockMoeve({ fetchItem: envelope('fetchItem', 'fetchItem_out', '') });
    await createMoeveClient(config).call('fetchItem', fetchItemInput, { sessionId: false });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(bodyOf('fetchItem')).toContain('<session><companyId>1</companyId><dialogName>Laioutr</dialogName></session>');
  });

  it('sends the loop id of a page', async () => {
    mockMoeve({ fetchItem: envelope('fetchItem', 'fetchItem_out', '') });
    await createMoeveClient(config).call('fetchItem', fetchItemInput, { sessionId: false, loopId: 'A' });

    expect(bodyOf('fetchItem')).toContain('<dialogName>Laioutr</dialogName><loopId>A</loopId></session>');
  });

  it('refuses a number the wire cannot carry, naming the field', async () => {
    mockMoeve({});
    await expect(
      createMoeveClient(config).call('fetchItem', { ...fetchItemInput, storeKey: Number.NaN }, { sessionId: false })
    ).rejects.toMatchObject({ name: 'AmetrasValidationError', field: 'inputFetchItem.storeKey' });
  });

  it('sends the input in the order of the schema, whatever order the caller used', async () => {
    mockMoeve({ fetchItem: envelope('fetchItem', 'fetchItem_out', '') });
    await createMoeveClient(config).call('fetchItem', { storeKey: 10, itemVersion: 1, itemNumber: 1234567 }, { sessionId: false });

    expect(bodyOf('fetchItem')).toContain(
      '<inputFetchItem><itemNumber>1234567</itemNumber><itemVersion>1</itemVersion><storeKey>10</storeKey></inputFetchItem>'
    );
  });

  it('refuses a field the schema does not have, naming it', async () => {
    const fetch = mockMoeve({});
    await expect(
      createMoeveClient(config).call('fetchItem', { ...fetchItemInput, 'x><y': 1 } as never, { sessionId: false })
    ).rejects.toMatchObject({ name: 'AmetrasValidationError', field: 'inputFetchItem.x><y' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a fraction or a non-digit text for an xs:int field', async () => {
    mockMoeve({});
    const client = createMoeveClient(config);

    await expect(client.call('fetchItem', { ...fetchItemInput, storeKey: 1.5 }, { sessionId: false })).rejects.toMatchObject({
      field: 'inputFetchItem.storeKey',
    });
    await expect(
      client.call('fetchItem', { ...fetchItemInput, storeKey: '1a' as unknown as number }, { sessionId: false })
    ).rejects.toMatchObject({ field: 'inputFetchItem.storeKey' });
  });

  it('sends digits given as text for an xs:int field, as card numbers longer than a number need', async () => {
    mockMoeve({ checkCustomerCardId: envelope('checkCustomerCardId', 'checkCustomerCardId_out', '') });
    await createMoeveClient(config).call(
      'checkCustomerCardId',
      { customerCardNumber: '12345678901234567' as unknown as number },
      { sessionId: false }
    );

    expect(bodyOf('checkCustomerCardId')).toContain('<customerCardNumber>12345678901234567</customerCardNumber>');
  });

  it('calls an operation only the documentation lists', async () => {
    mockMoeve({
      checkCustomerLogin002: envelope(
        'checkCustomerLogin002',
        'checkCustomerLogin002_out',
        '<outputCheckCustomerLogin002><creditLimit>500</creditLimit><customer><salutationCode>2</salutationCode></customer></outputCheckCustomerLogin002>'
      ),
    });
    const result = await createMoeveClient(config).call('checkCustomerLogin002', { numberOfCustomer: 1 });

    expect(bodyOf('checkCustomerLogin002')).toContain('<checkCustomerLogin002_in><inputCheckCustomerLogin002>');
    expect(result.output).toEqual([{ creditLimit: 500, customer: { salutationCode: 2 } }]);
  });
});

describe('createMoeveClient: session', () => {
  it('fetches the session id once per client', async () => {
    const fetch = mockMoeve({ fetchItem: envelope('fetchItem', 'fetchItem_out', '') });
    const client = createMoeveClient(config);
    await Promise.all([client.call('fetchItem', fetchItemInput), client.call('fetchItem', fetchItemInput)]);
    await client.call('fetchItem', fetchItemInput);

    expect(await client.sessionId()).toBe('S-1');
    expect(fetch.mock.calls.filter(([, init]) => String(init?.body).includes('<ser:fetchSessionId>'))).toHaveLength(1);
  });

  it('fetches again after a failed attempt', async () => {
    mockMoeve({ fetchSessionId: [new Response('', { status: 503 }), sessionResponse] });
    const client = createMoeveClient(config);

    await expect(client.sessionId()).rejects.toBeInstanceOf(AmetrasTransportError);
    expect(await client.sessionId()).toBe('S-1');
  });

  it('fails when MÖVE grants no session id', async () => {
    mockMoeve({
      fetchSessionId: envelope(
        'fetchSessionId',
        'fetchSessionId_out',
        '<outputFetchSessionId><companyId>1</companyId></outputFetchSessionId>'
      ),
    });

    await expect(createMoeveClient(config).sessionId()).rejects.toMatchObject({
      name: 'AmetrasTransportError',
      operation: 'fetchSessionId',
    });
  });
});

describe('createMoeveClient: response', () => {
  it('returns every row of a list, with xs:int fields as numbers and the rest as text', async () => {
    mockMoeve({
      fetchItem: envelope(
        'fetchItem',
        'fetchItem_out',
        '<outputFetchItem><availableStock> 0012 </availableStock><numberOfStorehouseLocation>3</numberOfStorehouseLocation></outputFetchItem>' +
          '<outputFetchItem><numberOfStorehouseLocation>-4</numberOfStorehouseLocation><orderBlock></orderBlock></outputFetchItem>'
      ),
    });
    const result = await createMoeveClient(config).call('fetchItem', fetchItemInput);

    expect(result).toEqual({
      output: [
        { availableStock: ' 0012 ', numberOfStorehouseLocation: 3 },
        { numberOfStorehouseLocation: -4, orderBlock: '' },
      ],
    });
  });

  it('drops list rows MÖVE sends as nil', async () => {
    mockMoeve({
      fetchItem: envelope(
        'fetchItem',
        'fetchItem_out',
        '<outputFetchItem xsi:nil="true"/><outputFetchItem><numberOfStorehouseLocation>3</numberOfStorehouseLocation></outputFetchItem>'
      ),
    });
    const result = await createMoeveClient(config).call('fetchItem', fetchItemInput);

    expect(result.output).toEqual([{ numberOfStorehouseLocation: 3 }]);
  });

  it('leaves out an xs:int field that is not a whole number and names it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockMoeve({
      fetchItem: envelope(
        'fetchItem',
        'fetchItem_out',
        '<outputFetchItem><availableStock>1</availableStock><numberOfStorehouseLocation>3a</numberOfStorehouseLocation></outputFetchItem>'
      ),
    });
    const result = await createMoeveClient(config).call('fetchItem', fetchItemInput);

    expect(result.output).toEqual([{ availableStock: '1' }]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/fetchItem.*outputFetchItem\.numberOfStorehouseLocation/));
  });

  it('reads lists nested in a row', async () => {
    mockMoeve({
      fetchItemStores: envelope(
        'fetchItemStores',
        'fetchItemStores_out',
        '<outputFetchItemStores><itemNumber>1234567</itemNumber><itemVersion>1</itemVersion><storeKey>10</storeKey>' +
          '<outputStruct><numberOfStorehouseLocation>3</numberOfStorehouseLocation></outputStruct></outputFetchItemStores>'
      ),
    });
    const result = await createMoeveClient(config).call('fetchItemStores', { inputStruct: [fetchItemInput] });

    expect(result.output).toEqual([
      { itemNumber: 1234567, itemVersion: 1, storeKey: 10, outputStruct: [{ numberOfStorehouseLocation: 3 }] },
    ]);
  });

  it('returns a single output as one row and an operation without output as none', async () => {
    mockMoeve({
      fetchSessionId: [sessionResponse],
      createCoupon: envelope('createCoupon', 'createCoupon_out', '<session><companyId>1</companyId></session>'),
    });
    const client = createMoeveClient(config);

    expect((await client.call('fetchSessionId', { userName: 'WEBSHOP' }, { sessionId: false })).output).toEqual([
      { companyId: 1, languageKey: 1, sessionId: 'S-1' },
    ]);
    expect(
      await client.call('createCoupon', { couponNumber: 1, effectiveDate: 20261203, numberOfCustomer: 2 }, { sessionId: false })
    ).toEqual({ output: [] });
  });

  it('returns the loop id of the next page', async () => {
    mockMoeve({
      fetchItem: envelope('fetchItem', 'fetchItem_out', '<session><companyId>1</companyId><loopId>B </loopId></session>'),
    });
    const result = await createMoeveClient(config).call('fetchItem', fetchItemInput);

    expect(result).toEqual({ output: [], loopId: 'B ' });
  });
});

describe('createMoeveClient: strict reading', () => {
  it('decodes character references once', async () => {
    mockMoeve({
      fetchItem: envelope(
        'fetchItem',
        'fetchItem_out',
        '<outputFetchItem><storehouseLocationCode>M&#246;bel &#xE4; &amp;#228;</storehouseLocationCode></outputFetchItem>'
      ),
    });
    const result = await createMoeveClient(config).call('fetchItem', fetchItemInput);

    expect(result.output).toEqual([{ storehouseLocationCode: 'Möbel ä &#228;' }]);
  });

  it('refuses a response with a document type declaration', async () => {
    mockMoeve({ fetchItem: `<!DOCTYPE x [<!ENTITY a "b">]>${envelope('fetchItem', 'fetchItem_out', '')}` });

    await expect(createMoeveClient(config).call('fetchItem', fetchItemInput)).rejects.toBeInstanceOf(AmetrasTransportError);
  });

  it('refuses the response of another operation', async () => {
    mockMoeve({
      fetchItem: envelope('checkCoupon', 'checkCoupon_out', '<exception><code>7002</code></exception>'),
    });

    await expect(createMoeveClient(config).call('fetchItem', fetchItemInput)).rejects.toBeInstanceOf(AmetrasTransportError);
  });

  it('refuses a response without its part', async () => {
    mockMoeve({
      fetchItem:
        '<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body>' +
        '<ns2:fetchItemResponse xmlns:ns2="http://server.soap.moeve.ametras.com/"></ns2:fetchItemResponse></S:Body></S:Envelope>',
    });

    await expect(createMoeveClient(config).call('fetchItem', fetchItemInput)).rejects.toBeInstanceOf(AmetrasTransportError);
  });
});

describe('createMoeveClient: exceptions', () => {
  it('treats a no-data code as an empty result', async () => {
    mockMoeve({
      fetchItem: envelope('fetchItem', 'fetchItem_out', '<exception><code>18</code><message>Keine Daten</message></exception>'),
    });

    expect(await createMoeveClient(config).call('fetchItem', fetchItemInput)).toEqual({ output: [] });
  });

  it('throws any other code as AmetrasError with the operation and all messages', async () => {
    mockMoeve({
      fetchItem: envelope(
        'fetchItem',
        'fetchItem_out',
        '<exception><code>7002</code><message>Passwort falsch</message></exception><exception><code>18</code></exception>'
      ),
    });
    const error = await createMoeveClient(config)
      .call('fetchItem', fetchItemInput)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AmetrasError);
    expect(error).toMatchObject({
      operation: 'fetchItem',
      code: 7002,
      messages: [
        { code: 7002, message: 'Passwort falsch' },
        { code: 18, message: '' },
      ],
    });
  });

  it.each([
    ['without output', '', false],
    ['beside output', '<outputFetchItem><numberOfStorehouseLocation>3</numberOfStorehouseLocation></outputFetchItem>', true],
  ])('tells whether a refusal came %s', async (_name, output, hadOutput) => {
    mockMoeve({
      fetchItem: envelope('fetchItem', 'fetchItem_out', `${output}<exception><code>7002</code><message>Warnung</message></exception>`),
    });
    const error = await createMoeveClient(config)
      .call('fetchItem', fetchItemInput)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AmetrasError);
    expect(error).toMatchObject({ code: 7002, hadOutput });
  });

  it('leaves open whether a refusal carried output when the operation defines none', async () => {
    mockMoeve({
      createCoupon: envelope('createCoupon', 'createCoupon_out', '<exception><code>7002</code><message>Warnung</message></exception>'),
    });
    const error = await createMoeveClient(config)
      .call('createCoupon', { couponNumber: 880100, effectiveDate: 20291231, numberOfCustomer: 4711 })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AmetrasError);
    expect((error as AmetrasError).hadOutput).toBeUndefined();
  });

  it('treats the MÖVE timeout code as a transport failure', async () => {
    mockMoeve({ fetchItem: envelope('fetchItem', 'fetchItem_out', '<exception><code>9999</code></exception>') });

    await expect(createMoeveClient(config).call('fetchItem', fetchItemInput)).rejects.toBeInstanceOf(AmetrasTransportError);
  });
});

describe('createMoeveClient: transport failures', () => {
  const failure = async () => {
    const error = await createMoeveClient(config)
      .call('fetchItem', fetchItemInput, { sessionId: false })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AmetrasTransportError);
    expect(error).toMatchObject({ operation: 'fetchItem' });
    expect((error as Error).message).not.toContain('gateway.test');
    expect((error as Error).message).not.toContain('key-123');
    return error as AmetrasTransportError;
  };

  it('reports an HTTP error status', async () => {
    mockMoeve({ fetchItem: new Response('<html><body>Bad Gateway</body></html>', { status: 502 }) });

    expect((await failure()).status).toBe(502);
  });

  it('reports the fault string of a SOAP fault', async () => {
    mockMoeve({
      fetchItem: new Response(
        '<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><S:Fault><faultcode>S:Server</faultcode>' +
          '<faultstring>Unmarshalling Error</faultstring></S:Fault></S:Body></S:Envelope>',
        { status: 500 }
      ),
    });
    const error = await failure();

    expect(error.status).toBe(500);
    expect(error.message).toContain('Unmarshalling Error');
  });

  it('reports a successful status whose body is not SOAP', async () => {
    mockMoeve({ fetchItem: '<html><body>Maintenance</body></html>' });

    await failure();
  });

  it('reports a network error', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new TypeError('fetch failed', { cause: new Error(`connect ECONNREFUSED ${ENDPOINT}`) })
    );

    await failure();
  });

  it('gives up after the timeout', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
        })
    );

    expect((await failure()).message).toMatch(/50 ms/);
  });
});

describe('createMoeveClient: all', () => {
  const page = (loopId: string, row: number) =>
    envelope(
      'fetchTenSalesContracts',
      'fetchTenSalesContracts_out',
      `<outputFetchTenSalesContracts><numberOfSalesContract>${row}</numberOfSalesContract></outputFetchTenSalesContracts>` +
        `<session><companyId>1</companyId><loopId>${loopId}</loopId></session>`
    );

  it('follows the loop id until MÖVE sends none', async () => {
    mockMoeve({ fetchTenSalesContracts: [page('A', 1), page('', 2)] });
    const rows = await createMoeveClient(config).all('fetchTenSalesContracts', { numberOfCustomer: 5 });

    expect(rows).toEqual([{ numberOfSalesContract: 1 }, { numberOfSalesContract: 2 }]);
    const pages = bodies.filter((body) => body.includes('<ser:fetchTenSalesContracts>'));
    expect(pages[0]).not.toContain('<loopId>');
    expect(pages[1]).toContain('<loopId>A</loopId>');
  });

  it('stops at the last page MÖVE marks', async () => {
    mockMoeve({ fetchTenSalesContracts: [page('A', 1), page('*LAST', 2), page('C', 3)] });
    const rows = await createMoeveClient(config).all('fetchTenSalesContracts', { numberOfCustomer: 5 });

    expect(rows).toHaveLength(2);
  });

  it('stops at the page cap and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockMoeve({ fetchTenSalesContracts: [page('A', 1), page('B', 2), page('C', 3), page('D', 4)] });
    const rows = await createMoeveClient(config).all('fetchTenSalesContracts', { numberOfCustomer: 5 }, { maxPages: 3 });

    expect(rows).toHaveLength(3);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/fetchTenSalesContracts.*3 pages/));
  });

  it('stops when MÖVE repeats the loop id it was sent, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockMoeve({ fetchTenSalesContracts: [page('A', 1), page('A', 2), page('B', 3)] });
    const rows = await createMoeveClient(config).all('fetchTenSalesContracts', { numberOfCustomer: 5 });

    expect(rows).toEqual([{ numberOfSalesContract: 1 }, { numberOfSalesContract: 2 }]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/fetchTenSalesContracts.*loop id/));
  });

  it('reads at least one page', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockMoeve({ fetchTenSalesContracts: [page('A', 1), page('B', 2)] });
    const rows = await createMoeveClient(config).all('fetchTenSalesContracts', { numberOfCustomer: 5 }, { maxPages: 0 });

    expect(rows).toEqual([{ numberOfSalesContract: 1 }]);
  });
});

describe('createMoeveClient: echo', () => {
  it('returns what MÖVE echoes', async () => {
    const fetch = mockMoeve({ get_echo: (body) => envelope('get_echo', 'echo_out', /<echo_in>(.*)<\/echo_in>/.exec(body)![1]!) });

    expect(await createMoeveClient(config).echo('test')).toBe('test');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(bodyOf('get_echo')).toContain('<ser:get_echo><echo_in>test</echo_in></ser:get_echo>');
  });
});

describe('createMoeveClient: fixtures transport', () => {
  const fixtures = createMoeveClient({ ...config, transport: 'fixtures' });

  it('answers from the fixture without network', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');

    expect(await fixtures.call('fetchItem', fetchItemInput)).toEqual({
      output: [{ numberOfStorehouseLocation: 3, availableStock: '2' }],
    });
    expect(typeof (await fixtures.echo('test'))).toBe('string');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('applies the exceptions a fixture carries like a live answer', async () => {
    expect(await fixtures.call('fetchTenSalesContracts', { numberOfCustomer: 1 })).toEqual({ output: [] });
    await expect(fixtures.call('checkCoupon', { couponNumber: '1' })).rejects.toMatchObject({ code: 7002 });
  });

  it('hands out a copy, so a caller cannot change the fixture', async () => {
    const first = await fixtures.call('fetchItem', fetchItemInput);
    first.output[0]!.availableStock = 'changed';

    expect((await fixtures.call('fetchItem', fetchItemInput)).output[0]!.availableStock).toBe('2');
  });

  it('names an operation that has no fixture', async () => {
    await expect(fixtures.call('changePassword', { numberOfCustomer: 1 })).rejects.toThrow(/changePassword/);
  });
});
