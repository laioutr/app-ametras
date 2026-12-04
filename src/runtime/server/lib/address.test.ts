import { afterEach, describe, expect, it, vi } from 'vitest';
import { lookupPostcodes, lookupStreets, moeveCountryOf, postcodeLookupInputOf, uniquePostcodes, uniqueStreets } from './address';
import { ametrasConfig } from './config';
import { moeveClientOf } from './moeve-client';
import { UnauthenticatedError } from '@laioutr-core/canonical-types/ecommerce';
import { actionTokenRegistry } from '@laioutr-core/core-types/orchestr';
import type { AmetrasContext } from './customer-orders';
import type { OutputFetchPostCodes, OutputFetchStreets } from '../moeve';
import { AddressPostcodesAction, AddressStreetsAction } from '../../shared/tokens/address';

const configOf = (extra: Record<string, unknown> = {}) =>
  ametrasConfig({
    defaultStoreKey: 10,
    dialogName: 'Laioutr',
    currency: 'EUR',
    amountsWithDecimalPoint: false,
    transport: 'fixtures',
    timeoutMs: 8000,
    ...extra,
  });

const GERMANY = { codeMappings: { country: { DE: 'D', AT: 'A' } }, addressLookup: { defaultCountry: 'DE' } };

const guest = (config = configOf(GERMANY)): AmetrasContext => ({
  moeve: moeveClientOf(config),
  config,
  customerNumber: () => Promise.reject(new UnauthenticatedError()),
});

const place = (postCode: string, placeName: string, patch: Partial<OutputFetchPostCodes> = {}): OutputFetchPostCodes => ({
  countryCode: 'D',
  directionOfTraffic: 0,
  postCode,
  place: placeName,
  ...patch,
});

const street = (name: string, patch: Partial<OutputFetchStreets> = {}): OutputFetchStreets => ({
  countryCode: 'D',
  postCode: '12345',
  street: name,
  ...patch,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('uniquePostcodes', () => {
  it('lists each postcode and city once, in the order MÖVE answers them', () => {
    expect(
      uniquePostcodes([
        place('12345', 'Beispielstadt', { street: 'Beispielweg' }),
        place('12346', 'Beispieldorf'),
        place('12345 ', ' Beispielstadt', { street: 'Lagerstraße', partialPlaceId: '01' }),
        place('12345', 'Nachbarort'),
      ])
    ).toEqual([
      { postcode: '12345', city: 'Beispielstadt' },
      { postcode: '12346', city: 'Beispieldorf' },
      { postcode: '12345', city: 'Nachbarort' },
    ]);
  });

  it('leaves out the empty rows MÖVE pads its pages with, and warns about a row with only one of the two', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(uniquePostcodes([place('', ''), place('12347', ''), place('12345', 'Beispielstadt')])).toEqual([
      { postcode: '12345', city: 'Beispielstadt' },
    ]);
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]?.[0])).toContain('12347');
  });
});

describe('uniqueStreets', () => {
  it('lists each street once, however MÖVE spaces or cases it, keeping the first spelling', () => {
    expect(
      uniqueStreets([
        street('Beispielweg'),
        street('Beispielweg ', { partialPlaceId: '01' }),
        street('BEISPIELWEG'),
        street('Bergstraße'),
        street(''),
      ])
    ).toEqual(['Beispielweg', 'Bergstraße']);
  });
});

describe('moeveCountryOf', () => {
  it('maps the country through codeMappings.country', () => {
    expect(moeveCountryOf('AT', configOf(GERMANY))).toBe('A');
  });

  it('takes addressLookup.defaultCountry when the request names no country', () => {
    expect(moeveCountryOf(undefined, configOf(GERMANY))).toBe('D');
  });

  it('sends an unmapped country as it is, and none when neither the request nor the settings name one', () => {
    expect(moeveCountryOf('CH', configOf(GERMANY))).toBe('CH');
    expect(moeveCountryOf(undefined, configOf())).toBeUndefined();
  });
});

describe('postcodeLookupInputOf', () => {
  it('searches by postcode when the query starts with a digit', () => {
    expect(postcodeLookupInputOf('123', 'D')).toEqual({ countryCode: 'D', postCode: '123' });
  });

  it('searches by place otherwise, in the characters MÖVE stores', () => {
    expect(postcodeLookupInputOf('Łęczna', undefined)).toEqual({ place: 'Leczna' });
  });
});

describe('lookupPostcodes', () => {
  it('asks MÖVE for one page and answers guests', async () => {
    const ametras = guest();
    const call = vi.spyOn(ametras.moeve, 'call');
    const all = vi.spyOn(ametras.moeve, 'all');
    const { postcodes } = await lookupPostcodes(ametras, { query: '1234' });
    expect(call).toHaveBeenCalledWith('fetchPostCodes', { countryCode: 'D', postCode: '1234' });
    expect(all).not.toHaveBeenCalled();
    expect(postcodes).toEqual([
      { postcode: '12345', city: 'Beispielstadt' },
      { postcode: '12346', city: 'Beispieldorf' },
      { postcode: '12347', city: 'Musterhausen' },
    ]);
  });
});

describe('lookupStreets', () => {
  it('asks MÖVE for the streets of a postcode that begin with the query', async () => {
    const ametras = guest();
    const call = vi.spyOn(ametras.moeve, 'call');
    const { streets } = await lookupStreets(ametras, { postcode: '12345', query: 'Be', country: 'DE' });
    expect(call).toHaveBeenCalledWith('fetchStreets', { countryCode: 'D', postCode: '12345', street: 'Be' });
    expect(streets).toEqual(['Beispielweg', 'Bergstraße']);
  });
});

describe('address action inputs', () => {
  const postcodesInput = actionTokenRegistry.getMetadata(AddressPostcodesAction)!.input!;
  const streetsInput = actionTokenRegistry.getMetadata(AddressStreetsAction)!.input!;

  it('refuse a query of fewer than two characters, so no request lists a whole country', () => {
    expect(postcodesInput.safeParse({ query: '1' }).success).toBe(false);
    expect(postcodesInput.safeParse({ query: ' 1 ' }).success).toBe(false);
    expect(streetsInput.safeParse({ postcode: '12345', query: 'B' }).success).toBe(false);
    expect(postcodesInput.safeParse({ query: '12' }).success).toBe(true);
  });

  it('refuse over-long values and a country that is no two-letter code', () => {
    expect(postcodesInput.safeParse({ query: 'x'.repeat(41) }).success).toBe(false);
    expect(postcodesInput.safeParse({ query: '12', country: 'DEU' }).success).toBe(false);
    expect(streetsInput.safeParse({ postcode: '1'.repeat(11), query: 'Be' }).success).toBe(false);
    expect(streetsInput.safeParse({ postcode: '12345', query: 'x'.repeat(41) }).success).toBe(false);
  });
});
