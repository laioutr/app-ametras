import { afterEach, describe, expect, it, vi } from 'vitest';
import { ametrasConfig } from './config';
import { cardNumberOf, checkCustomerCard, createCustomerCard } from './customer-card';
import { moeveClientOf } from './moeve-client';
import { InvalidFieldError, UnauthenticatedError } from '@laioutr-core/canonical-types/ecommerce';
import type { AmetrasContext } from './customer-orders';
import { AmetrasError } from '../moeve';

const CUSTOMER = 4711;

const configOf = (extra: Record<string, unknown> = {}) =>
  ametrasConfig({
    dialogName: 'Laioutr',
    currency: 'EUR',
    amountsWithDecimalPoint: false,
    transport: 'fixtures',
    timeoutMs: 8000,
    defaultStoreKey: 10,
    stores: [{ key: 501, name: 'Central warehouse', kind: 'warehouse' }],
    ...extra,
  });

const context = (config = configOf(), customerNumber: () => Promise<number> = async () => CUSTOMER): AmetrasContext => ({
  moeve: moeveClientOf(config),
  config,
  customerNumber,
});

const enrolment = { dateOfBirth: '1980-05-17', acceptedTermsVersion: '2026-11' };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('cardNumberOf', () => {
  it('reads up to 17 digits as text, so no digit is lost to a number', () => {
    expect(cardNumberOf('12345678901234567')).toBe('12345678901234567');
    expect(cardNumberOf(' 4711 ')).toBe('4711');
  });

  it.each([['123456789012345678'], [''], ['12 34'], ['12a4'], ['-1'], ['1e5']])('refuses "%s"', (raw) => {
    expect(() => cardNumberOf(raw)).toThrow(InvalidFieldError);
    expect(() => cardNumberOf(raw)).toThrow(expect.objectContaining({ data: { reason: 'INVALID_FORMAT', field: ['cardId'] } }));
  });
});

describe('checkCustomerCard', () => {
  it('answers only whether MÖVE knows the card, never who holds it', async () => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');

    const result = await checkCustomerCard(ametras, '12345678901234567');

    expect(call).toHaveBeenCalledWith('checkCustomerCardId', { customerCardNumber: '12345678901234567' });
    expect(result).toEqual({ valid: true });
  });

  it('answers a card MÖVE counts no card for, or does not answer for, as invalid', async () => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');

    call.mockResolvedValueOnce({ output: [{ countOfCustomerCards: 0, numberOfCustomer: 0 }] } as never);
    expect(await checkCustomerCard(ametras, '4711')).toEqual({ valid: false });

    call.mockResolvedValueOnce({ output: [] } as never);
    expect(await checkCustomerCard(ametras, '4711')).toEqual({ valid: false });
  });

  it('refuses a malformed number before asking MÖVE', async () => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');

    await expect(checkCustomerCard(ametras, '123456789012345678')).rejects.toBeInstanceOf(InvalidFieldError);
    expect(call).not.toHaveBeenCalled();
  });
});

describe('createCustomerCard', () => {
  it('issues the card through the documented operation by default, as an online card from the shop', async () => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');

    await createCustomerCard(ametras, enrolment);

    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith('createCustomerCard', {
      dateOfBirth: 19800517,
      numberOfCustomer: CUSTOMER,
      storeKey: 10,
      typeOfMedium: 'D',
      typeOfOrigin: 'S',
    });
  });

  it('calls the operation, medium and origin the retailer configures, and answers the new number', async () => {
    const ametras = context(configOf({ customerCard: { createOperation: 'createCustomerCard002', medium: 'P', origin: 'W' } }));
    const call = vi.spyOn(ametras.moeve, 'call');

    const result = await createCustomerCard(ametras, { ...enrolment, storeKey: 501 });

    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith('createCustomerCard002', {
      dateOfBirth: 19800517,
      numberOfCustomer: CUSTOMER,
      storeKey: 501,
      typeOfMedium: 'P',
      typeOfOrigin: 'W',
    });
    expect(result).toEqual({ cardNumber: '90000000000004711' });
  });

  it('books a store the retailer does not list to the default store, with a warning naming it', async () => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await createCustomerCard(ametras, { ...enrolment, storeKey: 999 });

    expect(call).toHaveBeenCalledWith('createCustomerCard', expect.objectContaining({ storeKey: 10 }));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('999'));
  });

  it('throws when MÖVE reports that it created no card', async () => {
    const ametras = context();
    vi.spyOn(ametras.moeve, 'call').mockResolvedValue({ output: [{ success: 'N' }] } as never);

    await expect(createCustomerCard(ametras, enrolment)).rejects.toBeInstanceOf(AmetrasError);
  });

  it('refuses an enrolment without accepted terms before anything else', async () => {
    const customerNumber = vi.fn(async () => CUSTOMER);
    const ametras = context(configOf(), customerNumber);
    const call = vi.spyOn(ametras.moeve, 'call');

    const error = await createCustomerCard(ametras, { ...enrolment, acceptedTermsVersion: '  ' }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(InvalidFieldError);
    expect((error as InvalidFieldError).data).toEqual({ reason: 'MISSING', field: ['acceptedTermsVersion'] });
    expect(customerNumber).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it('answers a guest as unauthenticated without asking MÖVE', async () => {
    const ametras = context(configOf(), () => Promise.reject(new UnauthenticatedError()));
    const call = vi.spyOn(ametras.moeve, 'call');

    await expect(createCustomerCard(ametras, enrolment)).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(call).not.toHaveBeenCalled();
  });
});
