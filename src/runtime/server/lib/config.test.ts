import { afterEach, describe, expect, it, vi } from 'vitest';
import { ametrasConfig, isEnabled, moeveClientOf } from './config';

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

describe('ametrasConfig', () => {
  it('reads the runtime config into a deeply frozen copy', () => {
    const raw = { ...live(), features: { stock: false }, stores: [{ key: 10, name: 'Lager', kind: 'warehouse' }] };
    const config = ametrasConfig(raw);

    expect(config).toMatchObject({ endpoint: 'https://gateway.example/moeve', companyId: 1, currency: 'EUR', transport: 'live' });
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.features)).toBe(true);
    expect(Object.isFrozen(config.stores?.[0])).toBe(true);
    raw.features.stock = true;
    expect(config.features?.stock).toBe(false);
  });

  it('reads the same runtime config object only once', () => {
    const raw = live();
    expect(ametrasConfig(raw)).toBe(ametrasConfig(raw));
    expect(ametrasConfig(live())).not.toBe(ametrasConfig(raw));
  });

  it('parses gateway headers delivered as a JSON string', () => {
    expect(ametrasConfig({ ...live(), gatewayHeaders: '{"x-api-key":"k"}' }).gatewayHeaders).toEqual({ 'x-api-key': 'k' });
  });

  it('runs on fixtures without connection settings', () => {
    const config = ametrasConfig({
      dialogName: 'Laioutr',
      currency: 'EUR',
      amountsWithDecimalPoint: false,
      transport: 'fixtures',
      timeoutMs: 8000,
    });
    expect(config).toMatchObject({ transport: 'fixtures', endpoint: '', companyId: 0, userName: '' });
  });

  it.each([
    ['a missing config', undefined, /ametras/],
    ['a live config without endpoint', { ...live(), endpoint: '' }, /"endpoint"/],
    ['a live config without user', { ...live(), userName: undefined }, /"userName"/],
    ['an unknown transport', { ...live(), transport: 'soap' }, /"transport"/],
    ['a timeout that is not positive', { ...live(), timeoutMs: 0 }, /"timeoutMs"/],
    ['a currency that is not ISO 4217', { ...live(), currency: '€' }, /"currency"/],
    ['a company that is not a positive integer', { ...live(), companyId: 1.5 }, /"companyId"/],
    ['gateway headers that are not an object', { ...live(), gatewayHeaders: '["x"]' }, /"gatewayHeaders"/],
  ])('fails with the app name on %s', (_case, raw, field) => {
    expect(() => ametrasConfig(raw)).toThrow('@laioutr-app/ametras');
    expect(() => ametrasConfig(raw)).toThrow(field);
  });
});

describe('isEnabled', () => {
  it('treats an absent switch as on and only an explicit false as off', () => {
    const config = ametrasConfig({ ...live(), features: { stock: false, orders: true } });
    expect(isEnabled(config, 'stock')).toBe(false);
    expect(isEnabled(config, 'orders')).toBe(true);
    expect(isEnabled(config, 'coupons')).toBe(true);
    expect(isEnabled(ametrasConfig(live()), 'stock')).toBe(true);
  });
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
