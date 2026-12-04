import { XMLParser } from 'fast-xml-parser';
import { AmetrasValidationError } from './errors';
import { moeveInputShapes, moeveShapes } from './generated/shapes';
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

const WHOLE_NUMBER = /^[+-]?\d+$/;

type FieldList = [field: string, shape: string][];

const SESSION_FIELDS: FieldList = [
  ['companyId', 'int'],
  ['dialogName', 'text'],
  ['loopId', 'text'],
  ['sessionId', 'text'],
];

const refuse = (path: string, problem: string) => new AmetrasValidationError(path, `${path} ${problem}`);

// Element names come only from the schema's field lists, so no caller key reaches the XML unchecked.
const writeFields = (value: object, fields: FieldList, path: string): string => {
  const known = new Set(fields.map(([field]) => field));
  const unknown = Object.keys(value).find((key) => !known.has(key));
  if (unknown !== undefined) throw refuse(`${path}.${unknown}`, 'is not a field MÖVE knows.');
  const record = value as Record<string, unknown>;
  return fields.map(([field, shape]) => writeValue(field, record[field], shape, `${path}.${field}`)).join('');
};

const writeItem = (name: string, item: unknown, shape: string, path: string): string => {
  if (item === undefined || item === null) return '';
  if (shape === 'int') {
    // Text is accepted for card numbers, which exceed what a number holds although the schema types them xs:int.
    const valid = typeof item === 'number' ? Number.isSafeInteger(item) : typeof item === 'string' && WHOLE_NUMBER.test(item);
    if (!valid) throw refuse(path, 'must be a whole number.');
    return `<${name}>${String(item)}</${name}>`;
  }
  if (shape === 'text') {
    if (typeof item !== 'string' && !(typeof item === 'number' && Number.isFinite(item))) throw refuse(path, 'must be text.');
    return `<${name}>${escapeXml(String(item))}</${name}>`;
  }
  const fields = moeveInputShapes[shape];
  if (!fields) throw new Error(`The MÖVE schema has no input type "${shape}".`);
  if (typeof item !== 'object' || Array.isArray(item)) throw refuse(path, 'must be a structure.');
  return `<${name}>${writeFields(item, fields, path)}</${name}>`;
};

const writeValue = (name: string, value: unknown, shape: string, path: string): string => {
  if (value === undefined || value === null) return '';
  const isList = shape.endsWith('[]');
  if (isList !== Array.isArray(value)) throw refuse(path, isList ? 'must be a list.' : 'must not be a list.');
  const itemShape = isList ? shape.slice(0, -2) : shape;
  return [value]
    .flat()
    .map((item) => writeItem(name, item, itemShape, path))
    .join('');
};

/** `inputType` names the schema type of the input element; an operation only the documentation lists borrows one. */
export const buildEnvelope = (
  op: string,
  definition: OperationDefinition,
  inputType: string | undefined,
  input: unknown,
  session: MoeveSession | undefined
): string => {
  let part: string;
  if ('scalar' in definition) {
    part = `<${definition.inPart}>${escapeXml(String(input))}</${definition.inPart}>`;
  } else {
    if (definition.input && !inputType) throw new Error(`The MÖVE operation "${op}" has no input type.`);
    const inputXml = definition.input && inputType ? writeValue(definition.input, input, inputType, definition.input) : '';
    const sessionXml = session ? `<session>${writeFields(session, SESSION_FIELDS, 'session')}</session>` : '';
    part = `<${definition.inPart}>${inputXml}${sessionXml}</${definition.inPart}>`;
  }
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
  // Decodes numeric character references such as &#228;, which MÖVE uses for characters outside its code page.
  htmlEntities: true,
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
  // SOAP forbids a document type declaration, and refusing it keeps entity expansion out of the parser.
  if (/<!DOCTYPE/i.test(xml)) return undefined;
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
 * Reads the answer part of an operation; undefined unless the body holds this operation's response element with its
 * part. `outputType` is passed in because an operation only the documentation lists borrows the output type of a sibling.
 */
export const readResponse = (
  op: string,
  definition: OperationDefinition,
  outputType: string | undefined,
  body: XmlElement
): MoeveRawResult | undefined => {
  const response = body[`${op}Response`];
  if (typeof response !== 'object' || Array.isArray(response)) return undefined;
  const raw = response[definition.outPart];
  if (raw === undefined) return undefined;
  const part = Array.isArray(raw) ? raw[0] : raw;
  if ('scalar' in definition) return { output: [textOf(part)], exceptions: [] };

  const wrapperShape: Shape = { exception: 'AmetrasException[]', session: 'AmetrasSession' };
  if (definition.output) {
    // An output type missing from the shapes reads as a structure of text fields.
    const type = outputType ?? 'Untyped';
    wrapperShape[definition.output] = definition.outputIsList ? `${type}[]` : type;
  }
  const wrapper = readStruct(op, part, wrapperShape, '');
  const exceptions = ((wrapper.exception ?? []) as { code?: number; message?: string }[]).map((entry) => ({
    code: entry.code ?? 0,
    message: entry.message ?? '',
  }));
  const output = definition.output === undefined ? [] : [wrapper[definition.output] ?? []].flat();
  const loopId = (wrapper.session as { loopId?: string } | undefined)?.loopId;
  return { output, exceptions, loopId: loopId?.trim() ? loopId : undefined };
};
