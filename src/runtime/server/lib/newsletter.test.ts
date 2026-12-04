import { afterEach, describe, expect, it, vi } from 'vitest';
import { ametrasConfig } from './config';
import { moeveClientOf } from './moeve-client';
import { newsletterErrorOf, newsletterFlagInputOf, subscribeNewsletter } from './newsletter';
import { InvalidFieldError, UnauthenticatedError } from '@laioutr-core/canonical-types/ecommerce';
import type { AmetrasContext } from './customer-orders';
import { AmetrasFeatureDisabledError, NewsletterEmailUnknownError } from '../../shared/tokens/errors';
import { AmetrasError, AmetrasTransportError, changeNewsletterFlagDummy, decodeFixed } from '../moeve';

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

const guest = (config = configOf({ features: { newsletter: true } })): AmetrasContext => ({
  moeve: moeveClientOf(config),
  config,
  customerNumber: () => Promise.reject(new UnauthenticatedError()),
});

const refusal = (code: number) => new AmetrasError('changeNewsletterFlag', code, [{ code, message: 'refused' }]);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('newsletterErrorOf', () => {
  it('answers an address MÖVE has no customer for with NewsletterEmailUnknownError, naming the MÖVE code', () => {
    const error = newsletterErrorOf(refusal(7026));
    expect(error).toBeInstanceOf(NewsletterEmailUnknownError);
    expect(error).toMatchObject({ code: 'AMETRAS_NEWSLETTER_EMAIL_UNKNOWN', data: { moeveCode: 7026 } });
  });

  it('answers an address MÖVE rejects as invalid with the canonical InvalidFieldError on email', () => {
    const error = newsletterErrorOf(refusal(1987));
    expect(error).toBeInstanceOf(InvalidFieldError);
    expect(error).toMatchObject({ data: { reason: 'INVALID_FORMAT', field: ['email'] } });
  });

  it('passes every other refusal and a transport error through as they are', () => {
    const other = refusal(4711);
    const transport = new AmetrasTransportError('changeNewsletterFlag', 'unreachable');
    expect(newsletterErrorOf(other)).toBe(other);
    expect(newsletterErrorOf(transport)).toBe(transport);
  });
});

describe('newsletterFlagInputOf', () => {
  it('sets the configured flag and writes the configured channels into the fixed-width Dummy, in order', () => {
    const input = newsletterFlagInputOf(' erika@example.invalid ', configOf({ newsletter: { flag: 'J', channels: ['EM', 'P'] } }));
    expect(input).toMatchObject({ eMail: 'erika@example.invalid', newsletterFlag: 'J' });
    expect(input.dummy).toHaveLength(20);
    expect(input.dummy?.slice(0, 4)).toBe('EMP ');
    expect(decodeFixed(changeNewsletterFlagDummy, input.dummy!)).toMatchObject({ channel01: 'EM', channel02: 'P', channel03: '' });
  });

  it('flags with J and leaves the Dummy out when the retailer names no channels', () => {
    expect(newsletterFlagInputOf('erika@example.invalid', configOf())).toEqual({
      eMail: 'erika@example.invalid',
      newsletterFlag: 'J',
    });
  });
});

describe('subscribeNewsletter', () => {
  it('is switched off unless the retailer switches it on, and then calls MÖVE not at all', async () => {
    const ametras = guest(configOf());
    const call = vi.spyOn(ametras.moeve, 'call');
    await expect(subscribeNewsletter(ametras, { email: 'erika@example.invalid' })).rejects.toBeInstanceOf(AmetrasFeatureDisabledError);
    expect(call).not.toHaveBeenCalled();
  });

  it('flags the address in MÖVE for a guest, without asking who the visitor is', async () => {
    const ametras = guest();
    const call = vi.spyOn(ametras.moeve, 'call');
    await expect(subscribeNewsletter(ametras, { email: 'erika@example.invalid' })).resolves.toEqual({ status: 'success' });
    expect(call).toHaveBeenCalledWith('changeNewsletterFlag', { eMail: 'erika@example.invalid', newsletterFlag: 'J' });
  });

  it('answers status error with a warning that does not name the address when MÖVE answers Success N', async () => {
    const ametras = guest();
    vi.spyOn(ametras.moeve, 'call').mockResolvedValue({ output: [{ success: 'N' }] } as never);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(subscribeNewsletter(ametras, { email: 'erika@example.invalid' })).resolves.toEqual({ status: 'error' });
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('erika');
  });

  it.each([
    [7026, NewsletterEmailUnknownError],
    [1987, InvalidFieldError],
  ])('throws the mapped error for MÖVE code %i', async (code, type) => {
    const ametras = guest();
    vi.spyOn(ametras.moeve, 'call').mockRejectedValue(refusal(code));
    await expect(subscribeNewsletter(ametras, { email: 'erika@example.invalid' })).rejects.toBeInstanceOf(type);
  });

  it('throws a transport error as it is', async () => {
    const ametras = guest();
    const transport = new AmetrasTransportError('changeNewsletterFlag', 'unreachable');
    vi.spyOn(ametras.moeve, 'call').mockRejectedValue(transport);
    await expect(subscribeNewsletter(ametras, { email: 'erika@example.invalid' })).rejects.toBe(transport);
  });
});
