import { type Body, bodyOf, faultOf } from './envelope';
import { MoeveError } from './moeveError';
import { MoeveFault } from './moeveFault';

const TIMEOUT_MS = 30_000;
/** Of MÖVE's own words in a message, which a stack trace may be. */
const REASON_CHARS = 300;

export interface SoapAccess {
  url: string;
  /** What a gateway in front of MÖVE asks for. */
  headers?: Record<string, string>;
}

export interface SoapOptions {
  signal?: AbortSignal;
  fetcher?: typeof fetch;
}

/** Sends envelopes to one of MÖVE's web services. No message names its address or headers: they may hold an access. */
export function soapCaller({ url, headers }: SoapAccess, { signal, fetcher = fetch }: SoapOptions = {}) {
  return async (name: string, envelope: string, { isWrite = false, timeoutMs = TIMEOUT_MS } = {}): Promise<Body> => {
    const timeout = AbortSignal.timeout(timeoutMs);
    let answer: { status: number; text: string };
    try {
      const response = await fetcher(url, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'text/xml; charset=utf-8', soapaction: '""' },
        body: envelope,
        // A followed redirect would carry the access to another address.
        redirect: 'manual',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      answer = { status: response.status, text: await response.text() };
    } catch {
      signal?.throwIfAborted();
      throw new MoeveError(`MÖVE did not answer ${name}. Check its address, or try again later.`);
    }
    const body = bodyOf(answer.text);
    const fault = body && faultOf(body);
    if (fault !== undefined) {
      // Its words may repeat what it was sent, and a write holds a buyer's data.
      throw new MoeveFault(`MÖVE could not carry out ${name}${isWrite ? '.' : `: ${fault.slice(0, REASON_CHARS) || 'it gave no reason'}`}`);
    }
    if (answer.status === 401 || answer.status === 403) {
      throw new MoeveError(`The gateway in front of MÖVE refused ${name} (${answer.status}). Check the header in the settings.`);
    }
    if (answer.status !== 200) throw new MoeveError(`MÖVE gave an unexpected answer to ${name} (${answer.status}).`);
    if (!body) throw new MoeveError(`What answered ${name} is not MÖVE's web service. Check its address.`);
    return body;
  };
}
