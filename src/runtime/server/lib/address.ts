import type { AmetrasConfig } from './config';
import type { AmetrasContext } from './customer-orders';
import type { AddressPostcodesAction, AddressStreetsAction } from '../../shared/tokens/address';
import type { InputFetchPostCodes, InputFetchStreets, OutputFetchPostCodes, OutputFetchStreets } from '../moeve';
import type { ActionTokenInputOf, ActionTokenOutputOf } from '@laioutr-core/core-types/orchestr';
import { toMoeveText } from '../moeve';

type Postcode = ActionTokenOutputOf<typeof AddressPostcodesAction>['postcodes'][number];

const textOf = (raw: string | undefined): string => raw?.trim() ?? '';

/** Each postcode and place once, in MÖVE's order; MÖVE answers a row per street and district. */
export const uniquePostcodes = (rows: readonly OutputFetchPostCodes[]): Postcode[] => {
  const seen = new Map<string, Postcode>();
  for (const row of rows) {
    const postcode = textOf(row.postCode);
    const city = textOf(row.place);
    if (!postcode || !city) {
      // MÖVE pads its pages with rows that carry neither.
      if (postcode || city) console.warn(`[ametras] address: left out postcode "${postcode}" place "${city}", which lacks the other.`);
      continue;
    }
    const key = JSON.stringify([postcode, city]);
    if (!seen.has(key)) seen.set(key, { postcode, city });
  }
  return [...seen.values()];
};

/** Each street once, however MÖVE cases it, keeping the first spelling; MÖVE answers a row per district. */
export const uniqueStreets = (rows: readonly OutputFetchStreets[]): string[] => {
  const seen = new Map<string, string>();
  for (const row of rows) {
    const street = textOf(row.street);
    const key = street.toLowerCase();
    if (street && !seen.has(key)) seen.set(key, street);
  }
  return [...seen.values()];
};

/** The MÖVE country code to search in: the request's country or the configured default, through `codeMappings.country`. */
export const moeveCountryOf = (
  country: string | undefined,
  config: Pick<AmetrasConfig, 'codeMappings' | 'addressLookup'>
): string | undefined => {
  const code = country ?? config.addressLookup.defaultCountry;
  if (code === undefined) return undefined;
  const countries = config.codeMappings?.country ?? {};
  return Object.hasOwn(countries, code) ? countries[code] : code;
};

const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

/** A query that starts with a digit is a postcode, anything else a place; that holds for the postcodes MÖVE retailers use. */
export const postcodeLookupInputOf = (query: string, countryCode: string | undefined): InputFetchPostCodes => {
  const text = query.trim();
  return defined(/^\d/.test(text) ? { countryCode, postCode: text } : { countryCode, place: toMoeveText(text) });
};

/** One page is enough for a lookup as the visitor types; a query that fills more is narrowed by typing on. */
export const lookupPostcodes = async (
  ametras: AmetrasContext,
  input: ActionTokenInputOf<typeof AddressPostcodesAction>
): Promise<ActionTokenOutputOf<typeof AddressPostcodesAction>> => {
  const { output } = await ametras.moeve.call(
    'fetchPostCodes',
    postcodeLookupInputOf(input.query, moeveCountryOf(input.country, ametras.config))
  );
  return { postcodes: uniquePostcodes(output) };
};

export const lookupStreets = async (
  ametras: AmetrasContext,
  input: ActionTokenInputOf<typeof AddressStreetsAction>
): Promise<ActionTokenOutputOf<typeof AddressStreetsAction>> => {
  const request: InputFetchStreets = defined({
    countryCode: moeveCountryOf(input.country, ametras.config),
    postCode: input.postcode.trim(),
    street: toMoeveText(input.query.trim()),
  });
  const { output } = await ametras.moeve.call('fetchStreets', request);
  return { streets: uniqueStreets(output) };
};
