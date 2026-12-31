import { describe, expect, it } from 'vitest';
import { checkConnection } from './checkConnection';
import { createCheckoutrClient } from './checkoutr/client';
import { createMoeveClient } from './moeve/client';
import { createProductrClient } from './productr/client';
import { AMETRAS_APP, settingsOf } from './settings';
import { json, moeveAnswering, soap } from '../../../test/fakes';

const answers = {
  get_echo: soap('get_echo', 'echo_out', 'Laioutr'),
  fetchSessionId: soap('fetchSessionId', 'fetchSessionId_out', '<outputFetchSessionId><sessionId>S-1</sessionId></outputFetchSessionId>'),
};
const moeveWith = (changed: Partial<typeof answers> = {}) =>
  createMoeveClient({ url: 'https://moeve.example.test', companyId: 1, userName: 'shop' }, moeveAnswering({ ...answers, ...changed }));
const always = (status: number, body: unknown) => ({ fetcher: (async () => json(status, body)) as typeof fetch });
const productr = createProductrClient('prt_x', always(200, { sources: [{ key: 'default' }, { key: '501', enabled: true }, { key: 'old', enabled: false }] }));

describe('checkConnection', () => {
  it('reads one thing of every side', async () => {
    const checkoutr = createCheckoutrClient('cka_x', always(200, { orders: [], next: null }));
    await expect(checkConnection(moeveWith(), productr, { checkoutr })).resolves.toEqual({
      stockSources: 2,
      checkoutr: 'connected',
      categoryTrees: 'not set up',
    });
  });

  it('fails for a Checkoutr token that cannot follow an order for a year', async () => {
    const fetcher = (async (url: string | URL | Request) => {
      const since = new URL(String(url)).searchParams.get('updated_since');
      if (since === null) return json(200, { orders: [], next: null });
      return json(400, { error: 'updated_since reaches back at most 31 days while the token\u2019s markets narrow the read', field: 'updated_since' });
    }) as typeof fetch;
    await expect(checkConnection(moeveWith(), productr, { checkoutr: createCheckoutrClient('cka_x', { fetcher }) })).rejects.toThrow('for every market');
  });

  it('leaves Checkoutr out while it is not set up', async () => {
    await expect(checkConnection(moeveWith(), productr)).resolves.toMatchObject({ checkoutr: 'not set up' });
  });

  it('fails where MÖVE answers something else than it was sent', async () => {
    await expect(checkConnection(moeveWith({ get_echo: soap('get_echo', 'echo_out', '') }), productr)).rejects.toThrow(
      'did not answer what'
    );
  });

  it('fails where a token is refused', async () => {
    await expect(checkConnection(moeveWith(), createProductrClient('x', always(401, {})))).rejects.toThrow('Productr refused the token');
    const checkoutr = createCheckoutrClient('x', always(401, {}));
    await expect(checkConnection(moeveWith(), productr, { checkoutr })).rejects.toThrow('Checkoutr refused the token');
  });
});

describe('settingsOf', () => {
  it('names what is missing of the access', () => {
    expect(() => settingsOf({ [AMETRAS_APP]: { moeveUrl: 'https://moeve.example.test', productrToken: 'x' } })).toThrow(
      'Not set: MÖVE company number, MÖVE user name.'
    );
  });
});
