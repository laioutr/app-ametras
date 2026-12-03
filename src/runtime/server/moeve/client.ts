import { documentedInputTypes, documentedOperations, documentedOutputTypes } from './documented-operations';
import { buildEnvelope, readEnvelope, readResponse } from './envelope';
import { AmetrasError, AmetrasTransportError, MOEVE_TIMEOUT_CODE, NO_DATA_CODES } from './errors';
import { answerFromFixture } from './fixtures-transport';
import { moeveOperations } from './generated/operations';
import { moeveInputTypes, moeveOutputTypes } from './generated/shapes';
import type { DocumentedOperationTypes } from './documented-operations';
import type { MoeveRawResult, OperationDefinition } from './envelope';
import type { MoeveOperationTypes } from './generated/types';

type OperationTypes = MoeveOperationTypes & DocumentedOperationTypes;

/** Every operation the client can call: those of the WSDL and those only the documentation lists. */
export type MoeveClientOperation = keyof OperationTypes;
export type MoeveClientInput<Op extends MoeveClientOperation> = OperationTypes[Op]['input'];
export type MoeveClientOutput<Op extends MoeveClientOperation> = OperationTypes[Op]['output'];

/** A single output is a one-element list and an operation without output returns none, so callers read one shape. */
export interface MoeveResult<Op extends MoeveClientOperation> {
  output: MoeveClientOutput<Op>[];
  loopId?: string;
}

export interface MoeveClientConfig {
  endpoint: string;
  companyId: number;
  dialogName: string;
  /** The user `fetchSessionId` signs in as. */
  userName: string;
  headers?: Record<string, string>;
  timeoutMs: number;
  transport: 'live' | 'fixtures';
}

export interface MoeveCallOptions {
  /** `false` sends the session with company and dialog only, which some operations accept. */
  sessionId?: boolean;
  loopId?: string;
}

export interface MoeveClient {
  call<Op extends MoeveClientOperation>(op: Op, input: MoeveClientInput<Op>, opts?: MoeveCallOptions): Promise<MoeveResult<Op>>;
  all<Op extends MoeveClientOperation>(op: Op, input: MoeveClientInput<Op>, opts?: { maxPages?: number }): Promise<MoeveClientOutput<Op>[]>;
  echo(text: string): Promise<string>;
  sessionId(): Promise<string>;
}

const DEFAULT_MAX_PAGES = 20;

const operationTable: Record<string, OperationDefinition | undefined> = { ...moeveOperations, ...documentedOperations };
const inputTypes: Record<string, string | undefined> = { ...moeveInputTypes, ...documentedInputTypes };
const outputTypes: Record<string, string | undefined> = { ...moeveOutputTypes, ...documentedOutputTypes };

const isLastPage = (loopId: string | undefined) => !loopId?.trim() || loopId.trim() === '*LAST';

const settle = (op: string, definition: OperationDefinition, raw: MoeveRawResult): { output: unknown[]; loopId?: string } => {
  if (raw.exceptions.length) {
    const failing = raw.exceptions.filter((entry) => !NO_DATA_CODES.has(entry.code));
    if (!failing.length) return { output: [] };
    if (failing.some((entry) => entry.code === MOEVE_TIMEOUT_CODE)) {
      throw new AmetrasTransportError(op, `MÖVE timed out processing ${op} (code ${MOEVE_TIMEOUT_CODE})`);
    }
    const canCarryOutput = 'scalar' in definition || definition.output !== undefined;
    throw new AmetrasError(op, failing[0]!.code, raw.exceptions, canCarryOutput ? raw.output.length > 0 : undefined);
  }
  return raw.loopId === undefined ? { output: raw.output } : { output: raw.output, loopId: raw.loopId };
};

export const createMoeveClient = (config: MoeveClientConfig): MoeveClient => {
  // The endpoint and headers can carry credentials, so no message below names them.
  const unreachable = (op: string, error: unknown) => {
    if ((error as { name?: unknown } | undefined)?.name === 'TimeoutError') {
      return new AmetrasTransportError(op, `MÖVE did not answer ${op} within ${config.timeoutMs} ms`);
    }
    const code = (error as { cause?: { code?: unknown } } | undefined)?.cause?.code;
    return new AmetrasTransportError(op, `MÖVE could not be reached for ${op}${typeof code === 'string' ? ` (${code})` : ''}`);
  };

  const post = async (op: string, envelope: string) => {
    try {
      const response = await fetch(config.endpoint, {
        method: 'POST',
        headers: { ...config.headers, 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '""' },
        body: envelope,
        signal: AbortSignal.timeout(config.timeoutMs),
      });
      return { status: response.status, ok: response.ok, text: await response.text() };
    } catch (error) {
      throw unreachable(op, error);
    }
  };

  const send = async (op: string, definition: OperationDefinition, input: unknown, opts: MoeveCallOptions) => {
    const session =
      'scalar' in definition ? undefined : (
        {
          companyId: config.companyId,
          dialogName: config.dialogName,
          loopId: opts.loopId,
          sessionId: opts.sessionId === false ? undefined : await sessionId(),
        }
      );
    const { status, ok, text } = await post(op, buildEnvelope(op, definition, inputTypes[op], input, session));
    const envelope = readEnvelope(text);
    if (envelope?.fault !== undefined) {
      throw new AmetrasTransportError(op, `MÖVE answered ${op} with a SOAP fault: ${envelope.fault}`, status);
    }
    if (!ok) throw new AmetrasTransportError(op, `MÖVE answered ${op} with HTTP ${status}`, status);
    const result = envelope && readResponse(op, definition, outputTypes[op], envelope.body);
    if (!result) throw new AmetrasTransportError(op, `MÖVE answered ${op} with something other than its SOAP response`, status);
    return result;
  };

  const call = async <Op extends MoeveClientOperation>(
    op: Op,
    input: MoeveClientInput<Op>,
    opts: MoeveCallOptions = {}
  ): Promise<MoeveResult<Op>> => {
    const definition = operationTable[op];
    if (!definition) throw new Error(`"${op}" is not a MÖVE operation this client knows.`);
    const raw = config.transport === 'fixtures' ? answerFromFixture(op) : await send(op, definition, input, opts);
    return settle(op, definition, raw) as MoeveResult<Op>;
  };

  let session: Promise<string> | undefined;
  const sessionId = () => {
    session ??= call('fetchSessionId', { userName: config.userName }, { sessionId: false })
      .then(({ output }) => {
        const id = output[0]?.sessionId;
        if (!id?.trim()) throw new AmetrasTransportError('fetchSessionId', 'MÖVE granted no session id');
        return id;
      })
      .catch((error: unknown) => {
        // A failed sign-in is retried on the next call instead of failing every call of this client.
        session = undefined;
        throw error;
      });
    return session;
  };

  const all = async <Op extends MoeveClientOperation>(
    op: Op,
    input: MoeveClientInput<Op>,
    opts: { maxPages?: number } = {}
  ): Promise<MoeveClientOutput<Op>[]> => {
    const maxPages = Math.max(1, opts.maxPages ?? DEFAULT_MAX_PAGES);
    const rows: MoeveClientOutput<Op>[] = [];
    let loopId: string | undefined;
    for (let page = 1; page <= maxPages; page++) {
      const sent = loopId;
      const result = await call(op, input, sent === undefined ? {} : { loopId: sent });
      rows.push(...result.output);
      loopId = result.loopId;
      if (isLastPage(loopId)) return rows;
      if (loopId === sent) {
        console.warn(`[ametras] MÖVE ${op}: answered with the loop id it was sent; stopped paging, the result may be incomplete.`);
        return rows;
      }
    }
    console.warn(`[ametras] MÖVE ${op}: stopped after ${maxPages} pages although MÖVE has more; the result is incomplete.`);
    return rows;
  };

  const echo = async (text: string) => (await call('get_echo', text)).output[0] ?? '';

  return { call, all, echo, sessionId };
};
