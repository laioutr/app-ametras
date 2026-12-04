import { afterEach, describe, expect, it, vi } from 'vitest';
import { ametrasConfig } from './config';
import { moeveClientOf } from './moeve-client';

const live = () => ({
  endpoint: 'https://gateway.example/moeve',
  companyId: 1,
  dialogName: 'Laioutr',
  userName: 'WEBSHOP',
  defaultStoreKey: 10,
  currency: 'EUR',
  amountsWithDecimalPoint: false,
  transport: 'live',
  timeoutMs: 8000,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('moeveClientOf', () => {
  it('builds a separate client each time, so no session outlives its request', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () =>
          new Response(
            '<?xml version="1.0"?><S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body>' +
              '<ns2:fetchSessionIdResponse xmlns:ns2="http://server.soap.moeve.ametras.com/"><fetchSessionId_out>' +
              '<outputFetchSessionId><companyId>1</companyId><sessionId>S-1</sessionId></outputFetchSessionId>' +
              '</fetchSessionId_out></ns2:fetchSessionIdResponse>' +
              '</S:Body></S:Envelope>',
            { status: 200 }
          )
      );
    const config = ametrasConfig({ ...live(), gatewayHeaders: { 'x-api-key': 'k' } });

    const first = moeveClientOf(config);
    const second = moeveClientOf(config);
    expect(first).not.toBe(second);

    await first.sessionId();
    await second.sessionId();
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://gateway.example/moeve');
    expect((init?.headers as Record<string, string>)['x-api-key']).toBe('k');
  });

  it('answers from fixtures under the fixtures transport', async () => {
    const config = ametrasConfig({ ...live(), transport: 'fixtures' });
    await expect(moeveClientOf(config).echo('ping')).resolves.toBe('fixtures');
  });
});
