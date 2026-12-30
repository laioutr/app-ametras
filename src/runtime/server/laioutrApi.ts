import { setTimeout } from 'node:timers/promises';

const TIMEOUT_MS = 30_000;
/** Laioutr's products take a bounded number of calls a minute; a long run waits instead of failing. */
const BUSY_WAIT_MS = 20_000;
const BUSY_WAITS = 6;

export interface ApiOptions {
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  busyWaitMs?: number;
}

export interface ApiAnswer {
  status: number;
  text: string;
}

/** Calls the public API of one of Laioutr's products with its token. `unanswered` is thrown when nothing comes back. */
export function apiCaller(base: string, token: string, unanswered: () => Error, options: ApiOptions = {}) {
  const { signal, fetcher = fetch, busyWaitMs = BUSY_WAIT_MS } = options;

  async function once(method: string, path: string, body?: object | string, headers?: Record<string, string>): Promise<ApiAnswer> {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try {
      const response = await fetcher(`${base}/${path}`, {
        method,
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${token}`,
          ...(body && { 'content-type': typeof body === 'string' ? 'text/csv; charset=utf-8' : 'application/json' }),
          ...headers,
        },
        ...(body && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
        // A followed redirect would carry the token to another address.
        redirect: 'manual',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      return { status: response.status, text: await response.text() };
    } catch {
      signal?.throwIfAborted();
      throw unanswered();
    }
  }

  return async (...call: Parameters<typeof once>): Promise<ApiAnswer> => {
    let answer = await once(...call);
    for (let waits = 0; answer.status === 429 && waits < BUSY_WAITS; waits += 1) {
      await setTimeout(busyWaitMs, undefined, { signal });
      answer = await once(...call);
    }
    return answer;
  };
}

/** The fields of an answer; none where it cannot be read. */
export function fieldsOf(text: string): Record<string, unknown> {
  try {
    return Object(JSON.parse(text)) as Record<string, unknown>;
  } catch {
    return {};
  }
}
