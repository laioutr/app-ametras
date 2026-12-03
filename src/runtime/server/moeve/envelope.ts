import { XMLParser } from 'fast-xml-parser';
import { AmetrasValidationError } from './errors';
import { moeveShapes } from './generated/shapes';
import type { AmetrasMessage } from './errors';

export const MOEVE_NAMESPACE = 'http://server.soap.moeve.ametras.com/';

export type OperationDefinition =
  | { inPart: string; outPart: string; scalar: true }
  | { inPart: string; outPart: string; wrapper: string; input?: string; output?: string; outputIsList: boolean };

export interface MoeveSession {
  companyId: number;
  dialogName: string;
  loopId?: string;
  sessionId?: string;
}

/** What one answer carries before the client decides what its exceptions mean. */
export interface MoeveRawResult {
  output: unknown[];
  exceptions: AmetrasMessage[];
  loopId?: string;
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

export const escapeXml = (text: string): string => text.replace(/[&<>]/g, (char) => ENTITIES[char]!);

const serialize = (name: string, value: unknown, path: string): string => {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return value.map((item) => serialize(name, item, path)).join('');
  if (typeof value === 'object') {
    const children = Object.entries(value).map(([field, child]) => serialize(field, child, `${path}.${field}`));
    return `<${name}>${children.join('')}</${name}>`;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new AmetrasValidationError(path, `${path} is ${value}, which MÖVE cannot take as a number.`);
  }
  return `<${name}>${escapeXml(String(value))}</${name}>`;
};

export const buildEnvelope = (op: string, definition: OperationDefinition, input: unknown, session: MoeveSession | undefined): string => {
  const part =
    'scalar' in definition ?
      `<${definition.inPart}>${escapeXml(String(input))}</${definition.inPart}>`
    : `<${definition.inPart}>${definition.input ? serialize(definition.input, input, definition.input) : ''}${serialize(
        'session',
        // In the schema's sequence order, however the caller built the session.
        session && { companyId: session.companyId, dialogName: session.dialogName, loopId: session.loopId, sessionId: session.sessionId },
        'session'
      )}</${definition.inPart}>`;
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="${MOEVE_NAMESPACE}">` +
    `<soapenv:Header/><soapenv:Body><ser:${op}>${part}</ser:${op}></soapenv:Body></soapenv:Envelope>`
  );
};

// Values stay verbatim: fixed-width fields and loop ids carry meaning in their padding.
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
});

type XmlNode = string | XmlElement;
interface XmlElement {
  [key: string]: XmlNode | XmlNode[];
}

const isElementKey = (key: string) => !key.startsWith('#') && !key.startsWith('@_');

const isNil = (node: XmlNode) => typeof node === 'object' && (node['@_nil'] === 'true' || node['@_nil'] === '1');

const textOf = (node: XmlNode | undefined): string => {
  if (node === undefined) return '';
  if (typeof node === 'string') return node;
  const text = node['#text'];
  return typeof text === 'string' ? text : '';
};

/** The SOAP body of a response, or its fault string; undefined when the text is no SOAP envelope at all. */
export const readEnvelope = (xml: string): { body: XmlElement; fault?: string } | undefined => {
  let parsed: XmlElement;
  try {
    parsed = parser.parse(xml) as XmlElement;
  } catch {
    return undefined;
  }
  const envelope = parsed.Envelope;
  const body = typeof envelope === 'object' && !Array.isArray(envelope) ? envelope.Body : undefined;
  if (typeof body !== 'object' || Array.isArray(body)) return undefined;
  const fault = body.Fault;
  if (fault !== undefined) {
    const detail = typeof fault === 'object' && !Array.isArray(fault) ? fault.faultstring : undefined;
    return { body, fault: textOf(Array.isArray(detail) ? detail[0] : detail).trim() || 'no fault string' };
  }
  return { body };
};

const WHOLE_NUMBER = /^[+-]?\d+$/;

type Shape = Record<string, string>;

const readValue = (op: string, node: XmlNode, descriptor: string, path: string): unknown => {
  if (descriptor === 'text') return textOf(node);
  if (descriptor === 'int') {
    const text = textOf(node).trim();
    if (!text) return undefined;
    const value = Number(text);
    if (WHOLE_NUMBER.test(text) && Number.isSafeInteger(value)) return value;
    console.warn(`[ametras] MÖVE ${op}: ${path} is not a whole number; the field is left out.`);
    return undefined;
  }
  return readStruct(op, node, moeveShapes[descriptor] ?? {}, path);
};

/** Shapes the parsed XML after the schema: lists as arrays, xs:int as numbers, nil items dropped. */
const readStruct = (op: string, node: XmlNode, shape: Shape, path: string): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  if (typeof node !== 'object') return result;
  for (const [field, raw] of Object.entries(node)) {
    if (!isElementKey(field)) continue;
    const descriptor = shape[field] ?? 'text';
    const isList = descriptor.endsWith('[]');
    const fieldPath = path ? `${path}.${field}` : field;
    const values = [raw]
      .flat()
      .filter((item) => !isNil(item))
      .map((item) => readValue(op, item, isList ? descriptor.slice(0, -2) : descriptor, fieldPath))
      .filter((value) => value !== undefined);
    if (isList) result[field] = values;
    else if (values.length) result[field] = values[0];
  }
  return result;
};

/**
 * Reads the answer part of an operation; undefined when the body lacks the response element. `outputType` is passed
 * in because an operation only the documentation lists borrows the output type of a sibling.
 */
export const readResponse = (
  op: string,
  definition: OperationDefinition,
  outputType: string | undefined,
  body: XmlElement
): MoeveRawResult | undefined => {
  const responseKey = Object.keys(body).find(isElementKey);
  const response = responseKey === undefined ? undefined : body[responseKey];
  if (response === undefined || Array.isArray(response)) return undefined;
  const raw = typeof response === 'object' ? response[definition.outPart] : undefined;
  const part = Array.isArray(raw) ? raw[0] : raw;
  if ('scalar' in definition) return { output: [textOf(part)], exceptions: [] };

  const wrapperShape: Shape = { exception: 'AmetrasException[]', session: 'AmetrasSession' };
  if (definition.output) {
    // An output type missing from the shapes reads as a structure of text fields.
    const type = outputType ?? 'Untyped';
    wrapperShape[definition.output] = definition.outputIsList ? `${type}[]` : type;
  }
  const wrapper = part === undefined ? {} : readStruct(op, part, wrapperShape, '');
  const exceptions = ((wrapper.exception ?? []) as { code?: number; message?: string }[]).map((entry) => ({
    code: entry.code ?? 0,
    message: entry.message ?? '',
  }));
  const output = definition.output === undefined ? [] : [wrapper[definition.output] ?? []].flat();
  const loopId = (wrapper.session as { loopId?: string } | undefined)?.loopId;
  return { output, exceptions, loopId: loopId?.trim() ? loopId : undefined };
};
