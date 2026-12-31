import { XMLParser } from 'fast-xml-parser';
import type { Operation, Shape } from './operations';

const NAMESPACE = 'http://server.soap.moeve.ametras.com/';
const SESSION: Shape = { companyId: 'int', dialogName: 'text', loopId: 'text', sessionId: 'text' };

export interface Session {
  companyId: number;
  dialogName: string;
  /** The place in a list MÖVE hands out in parts. */
  loopId?: string;
  sessionId?: string;
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const escaped = (text: string) => text.replace(/[&<>]/g, (sign) => ENTITIES[sign]!);

const isList = (shape: Shape): shape is readonly [Shape] => Array.isArray(shape);

function written(name: string, value: unknown, shape: Shape): string {
  if (value === undefined) return '';
  if (isList(shape)) return (value as unknown[]).map((element) => written(name, element, shape[0])).join('');
  if (typeof shape === 'string') {
    if (shape === 'int' && !Number.isSafeInteger(value)) throw new TypeError(`${name} is not a whole number`);
    return `<${name}>${escaped(String(value))}</${name}>`;
  }
  const fields = value as Record<string, unknown>;
  return `<${name}>${Object.entries(shape)
    .map(([field, of]) => written(field, fields[field], of))
    .join('')}</${name}>`;
}

const enveloped = (operation: string, part: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="${NAMESPACE}"><soapenv:Header/><soapenv:Body><ser:${operation}>${part}</ser:${operation}></soapenv:Body></soapenv:Envelope>`;

export const requestOf = (name: string, { input }: Operation, value: unknown, session: Session) =>
  enveloped(name, `<${name}_in>${written(input.name, value, input.shape)}${written('session', session, SESSION)}</${name}_in>`);

/** MÖVE's sign of life: it answers the text it was sent. */
export const echoRequestOf = (text: string) => enveloped('get_echo', `<echo_in>${escaped(text)}</echo_in>`);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  // Some of MÖVE's fields hold several values at fixed places, so their blanks count.
  trimValues: false,
  // MÖVE writes letters outside its code page as numeric references.
  htmlEntities: true,
});

export type Node = Record<string, unknown>;
/** The elements of one name: none, one or several. */
export const listOf = (value: unknown): unknown[] => (value === undefined ? [] : [value].flat());
export const nodeOf = (value: unknown): Node | undefined => {
  const [first] = listOf(value);
  return typeof first === 'object' && first !== null ? (first as Node) : undefined;
};
/** The elements of one name that hold others. */
export const nodesOf = (value: unknown): Node[] => listOf(value).filter((one): one is Node => typeof one === 'object' && one !== null);
export const textOf = (value: unknown): string => (typeof value === 'string' ? value : String(nodeOf(value)?.['#text'] ?? ''));
const isNil = (value: unknown) => ['true', '1'].includes(String(nodeOf(value)?.['@_nil']));

function read(value: unknown, shape: Shape): unknown {
  if (isList(shape)) {
    return listOf(value)
      .filter((element) => !isNil(element))
      .map((element) => read(element, shape[0]));
  }
  if (shape === 'text') return textOf(value);
  if (shape === 'int') {
    const text = textOf(value).trim();
    return /^[+-]?\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : undefined;
  }
  const fields = nodeOf(value) ?? {};
  return Object.fromEntries(
    Object.entries(shape)
      .filter(([field, of]) => fields[field] !== undefined && (isList(of) || !isNil(fields[field])))
      .map(([field, of]) => [field, read(isList(of) ? fields[field] : listOf(fields[field])[0], of)])
  );
}

export type Body = Node;

/** What the envelope of an answer holds; undefined where it is none. A fault comes as `Fault`. */
export function bodyOf(xml: string): Body | undefined {
  // SOAP forbids a document type, and without one no entity can be made to grow.
  if (/<!DOCTYPE/i.test(xml)) return undefined;
  try {
    return nodeOf(nodeOf((parser.parse(xml) as Node).Envelope)?.Body);
  } catch {
    return undefined;
  }
}

export const faultOf = (body: Body) => (body.Fault === undefined ? undefined : textOf(nodeOf(body.Fault)?.faultstring).trim());

export const echoOf = (body: Body): string | undefined => {
  const answer = nodeOf(body.get_echoResponse);
  return answer && textOf(answer.echo_out);
};

export interface Answer {
  rows: unknown[];
  exceptions: { code: number; message: string }[];
  /** Where a list goes on; undefined at its end. */
  loopId?: string;
}

/** Undefined where the body answers another operation, or none. */
export function answerOf(name: string, { output, answerPart = `${name}_out` }: Operation, body: Body): Answer | undefined {
  const part = nodeOf(body[`${name}Response`])?.[answerPart];
  // A write that went through may answer an empty part.
  const answer = part === '' ? {} : nodeOf(part);
  if (!answer) return undefined;
  const loopId = textOf(nodeOf(answer.session)?.loopId);
  return {
    rows:
      output ?
        listOf(answer[output.name])
          .filter((row) => !isNil(row))
          .map((row) => read(row, output.shape))
      : [],
    exceptions: listOf(answer.exception)
      .filter((entry) => !isNil(entry))
      .map((entry) => ({ code: Number(textOf(nodeOf(entry)?.code)) || 0, message: textOf(nodeOf(entry)?.message).trim() })),
    ...(loopId.trim() && loopId.trim() !== '*LAST' && { loopId }),
  };
}
