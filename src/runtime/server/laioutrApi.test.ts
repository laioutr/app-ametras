import { describe, expect, it } from 'vitest';
import { apiCaller } from './laioutrApi';
import { json } from '../../../test/fakes';

describe('a token', () => {
  it('is never sent on by a redirect', async () => {
    const redirects: (string | undefined)[] = [];
    const fetcher = (async (_url: string | URL | Request, init: RequestInit = {}) => {
      redirects.push(init.redirect);
      return json(200, { token: 'jwt' });
    }) as typeof fetch;
    await apiCaller('https://api.example.test', 'token', () => new Error('none'), { fetcher })('GET', 'orders');
    expect(redirects).toEqual(['manual']);
  });
});
