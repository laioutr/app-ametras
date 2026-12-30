import { answerOf, bodyOf, echoOf, echoRequestOf, faultOf, requestOf } from './envelope';
import { MoeveError } from './moeveError';
import { MoeveFault } from './moeveFault';
import { MoeveRefusal } from './moeveRefusal';
import { type InputOf, MOEVE_OPERATIONS, type Operation, type OperationName, type OutputOf } from './operations';

/** The name MÖVE notes on what this app asks. */
const DIALOG = 'Laioutr';
const TIMEOUT_MS = 30_000;
/** MÖVE's codes for a search that found nothing. */
const NOTHING_FOUND: ReadonlySet<number> = new Set([18, 317, 1411, 1798, 2536]);
/** MÖVE's code for having given up on the request by itself. */
const GAVE_UP = 9999;
/** Far more than any list holds. */
const MAX_PARTS = 1000;
/** What marks the last position of a sales contract. */
const LAST = '*LAST';

export interface MoeveAccess {
  url: string;
  companyId: number;
  userName: string;
  /** What a gateway in front of MÖVE asks for. */
  headers?: Record<string, string>;
}

export interface MoeveOptions {
  signal?: AbortSignal;
  fetcher?: typeof fetch;
}

export interface MoeveClient {
  /** Whether MÖVE answers what it was sent. */
  echoes(text: string): Promise<boolean>;
  /** Signs in; the session is kept for the calls after. `anew` opens another one. */
  signIn(options?: { anew?: boolean }): Promise<string>;
  /** Asks one operation in the session. `isLast` closes the positions of a sales contract. */
  ask<Name extends OperationName>(name: Name, input: InputOf<Name>, options?: { isLast?: boolean }): Promise<OutputOf<Name>[]>;
  /** The whole of a list MÖVE hands out in parts. `onNothingFound` hears of it where MÖVE says so, even beside rows. */
  askAll<Name extends OperationName>(name: Name, input: InputOf<Name>, options?: { onNothingFound?: () => void }): Promise<OutputOf<Name>[]>;
}

/** The web service MÖVE offers shops. No message names its address or headers: they may hold an access. */
export function createMoeveClient(access: MoeveAccess, { signal, fetcher = fetch }: MoeveOptions = {}): MoeveClient {
  async function post(name: string, envelope: string, isWrite = false) {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let answer: { status: number; text: string };
    try {
      const response = await fetcher(access.url, {
        method: 'POST',
        headers: { ...access.headers, 'content-type': 'text/xml; charset=utf-8', soapaction: '""' },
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
      throw new MoeveFault(`MÖVE could not carry out ${name}${isWrite ? '.' : `: ${fault || 'it gave no reason'}`}`);
    }
    if (answer.status === 401 || answer.status === 403) {
      throw new MoeveError(`The gateway in front of MÖVE refused ${name} (${answer.status}). Check the header in the settings.`);
    }
    if (answer.status !== 200) throw new MoeveError(`MÖVE gave an unexpected answer to ${name} (${answer.status}).`);
    if (!body) throw new MoeveError(`What answered ${name} is not MÖVE's web service. Check its address.`);
    return body;
  }

  async function call<Name extends OperationName>(name: Name, input: InputOf<Name>, given: { sessionId?: string; loopId?: string } = {}) {
    const operation: Operation = MOEVE_OPERATIONS[name];
    const session = { companyId: access.companyId, dialogName: DIALOG, ...given };
    const answer = answerOf(name, operation, await post(name, requestOf(name, operation, input, session), operation.isWrite));
    if (!answer) throw new MoeveError(`MÖVE gave an answer to ${name} that cannot be read.`);
    const refusals = answer.exceptions.filter(({ code }) => operation.isWrite || !NOTHING_FOUND.has(code));
    if (refusals.some(({ code }) => code === GAVE_UP)) throw new MoeveError(`MÖVE took too long for ${name}. Try again later.`);
    if (refusals.length > 0) {
      const words = operation.isWrite ? [] : refusals.map(({ message }) => message).filter(Boolean);
      throw new MoeveRefusal(
        name,
        refusals.map(({ code }) => code),
        words.join('; ')
      );
    }
    return { rows: answer.rows as OutputOf<Name>[], loopId: answer.loopId, isNothingFound: answer.exceptions.length > 0 };
  }

  let session: Promise<string> | undefined;
  async function openSession() {
    const [opened] = (await call('fetchSessionId', { userName: access.userName })).rows;
    if (!opened?.sessionId?.trim()) throw new MoeveError('MÖVE opened no session. Check the user name and the company number.');
    return opened.sessionId;
  }

  function signIn({ anew = false } = {}) {
    if (anew) session = undefined;
    session ??= openSession().catch((error: unknown) => {
      session = undefined;
      throw error;
    });
    return session;
  }

  return {
    signIn,
    ask: async (name, input, { isLast = false } = {}) =>
      (await call(name, input, { sessionId: await signIn(), ...(isLast && { loopId: LAST }) })).rows,
    async askAll(name, input, { onNothingFound } = {}) {
      const rows: OutputOf<typeof name>[] = [];
      let loopId: string | undefined;
      for (let part = 0; part < MAX_PARTS; part += 1) {
        const answer = await call(name, input, { sessionId: await signIn(), ...(loopId !== undefined && { loopId }) });
        rows.push(...answer.rows);
        if (answer.isNothingFound) onNothingFound?.();
        if (answer.loopId === undefined) return rows;
        if (answer.loopId === loopId) break;
        loopId = answer.loopId;
      }
      throw new MoeveError(`MÖVE did not come to an end of ${name}.`);
    },
    echoes: async (text) => echoOf(await post('get_echo', echoRequestOf(text))) === text,
  };
}
