import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ametrasConfig } from './config';
import { checkCoupon, couponStatusOf, customerCouponOf, customerCoupons, issueCoupon } from './coupon';
import { moeveClientOf } from './moeve-client';
import { UnauthenticatedError } from '@laioutr-core/canonical-types/ecommerce';
import type { AmetrasContext } from './customer-orders';
import type { OutputFetchCustomerCoupons } from '../moeve';
import { AmetrasError, AmetrasTransportError, AmetrasValidationError } from '../moeve';
import { moeveFixtures } from '../moeve/fixtures/index';

const CUSTOMER = 4711;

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

const MAPPINGS = { couponType: { B: 'reward', G: 'gift-card' }, couponStatus: { I: 'disabled', A: 'active' } };

const context = (
  config = configOf({ codeMappings: MAPPINGS }),
  customerNumber: () => Promise<number> = async () => CUSTOMER
): AmetrasContext => ({ moeve: moeveClientOf(config), config, customerNumber });

const row = (patch: Partial<OutputFetchCustomerCoupons> = {}): OutputFetchCustomerCoupons => ({
  couponNumber: 880001,
  couponType: 'B',
  couponAmount: '5000',
  redeemAmount: '2500',
  remainingAmount: '2500',
  issueDate: 20261102,
  ...patch,
});

const TODAY = '2026-12-03';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T09:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('customerCouponOf', () => {
  it('maps the amounts to cents, the type to a kind and the issue date', () => {
    expect(customerCouponOf(row(), configOf({ codeMappings: MAPPINGS }), TODAY)).toEqual({
      code: '880001',
      kind: 'reward',
      status: 'active',
      value: { amount: 2500, currency: 'EUR' },
      initialValue: { amount: 5000, currency: 'EUR' },
      issuedOn: '2026-11-02',
    });
  });

  it('reads amounts written with a decimal point as the same cents', () => {
    const coupon = customerCouponOf(
      row({ couponAmount: '50.00', redeemAmount: '25.5', remainingAmount: '24.50' }),
      configOf({ amountsWithDecimalPoint: true }),
      TODAY
    );
    expect(coupon.value).toEqual({ amount: 2450, currency: 'EUR' });
    expect(coupon.initialValue).toEqual({ amount: 5000, currency: 'EUR' });
  });

  it('derives what is left from the amount and the redeemed part when MÖVE leaves it out', () => {
    expect(customerCouponOf(row({ remainingAmount: '' }), configOf(), TODAY).value).toEqual({ amount: 2500, currency: 'EUR' });
  });

  it('reads a coupon with nothing left as redeemed', () => {
    expect(customerCouponOf(row({ remainingAmount: '0' }), configOf(), TODAY).status).toBe('redeemed');
  });

  it('makes an unknown or unmapped coupon type a gift card, with a warning naming the coupon and the type', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const coupon = customerCouponOf(row({ couponType: 'Q' }), configOf({ codeMappings: MAPPINGS }), TODAY);

    expect(coupon).toMatchObject({ kind: 'gift-card', kindLabel: 'Q' });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/880001.*"Q"/));
  });

  it('makes a coupon without a type a gift card, silently', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(customerCouponOf(row({ couponType: ' ' }), configOf(), TODAY).kind).toBe('gift-card');
    expect(warn).not.toHaveBeenCalled();
  });

  it('throws on an amount that is not one', () => {
    expect(() => customerCouponOf(row({ remainingAmount: 'abc' }), configOf(), TODAY)).toThrow(AmetrasValidationError);
  });
});

describe('couponStatusOf', () => {
  const config = configOf({ codeMappings: MAPPINGS });
  const balance = { amount: 1000, currency: 'EUR' };

  it('reads a coupon with balance, unexpired and without a blocking code as active', () => {
    expect(couponStatusOf({ code: '1', assetCode: '', balance, validUntil: '2026-12-31' }, config, TODAY)).toEqual({ status: 'active' });
    expect(couponStatusOf({ code: '1', assetCode: 'A', balance, validUntil: TODAY }, config, TODAY)).toEqual({ status: 'active' });
  });

  it('lets a mapped status other than active decide, before balance and date', () => {
    expect(couponStatusOf({ code: '1', assetCode: 'I', balance, validUntil: '2026-12-31' }, config, TODAY)).toEqual({ status: 'disabled' });
  });

  it('reads a coupon past its last day as expired', () => {
    expect(couponStatusOf({ code: '1', assetCode: '', balance, validUntil: '2026-12-02' }, config, TODAY)).toEqual({ status: 'expired' });
  });

  it('makes an unmapped code unknown, with the code as label and a warning naming the coupon and the code', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(couponStatusOf({ code: '880001', assetCode: 'Z', balance }, config, TODAY)).toEqual({ status: 'unknown', statusLabel: 'Z' });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/880001.*"Z"/));
  });
});

describe('customerCoupons', () => {
  it("lists the customer's coupons, following MÖVE's pages", async () => {
    const ametras = context();
    const all = vi.spyOn(ametras.moeve, 'all');

    const coupons = await customerCoupons(ametras);

    expect(all).toHaveBeenCalledWith('fetchCustomerCoupons', { numberOfCustomer: CUSTOMER });
    expect(coupons.map((coupon) => coupon.code)).toEqual(['880001', '880002']);
  });

  it('answers no coupons when MÖVE reports that the customer has none', async () => {
    const fixture = moeveFixtures.fetchCustomerCoupons;
    moeveFixtures.fetchCustomerCoupons = { output: [], exception: [{ code: 2536, message: 'No coupon' }] };
    try {
      expect(await customerCoupons(context())).toEqual([]);
    } finally {
      moeveFixtures.fetchCustomerCoupons = fixture;
    }
  });

  it('leaves out an unreadable coupon and MÖVE padding rows, with a warning naming the coupon', async () => {
    const ametras = context();
    vi.spyOn(ametras.moeve, 'all').mockResolvedValue([
      row(),
      row({ couponNumber: 880009, remainingAmount: '1.5' }),
      row({ couponNumber: 0 }),
    ] as never);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect((await customerCoupons(ametras)).map((coupon) => coupon.code)).toEqual(['880001']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('880009'));
  });

  it('answers a guest as unauthenticated without asking MÖVE', async () => {
    const ametras = context(undefined, () => Promise.reject(new UnauthenticatedError()));
    const all = vi.spyOn(ametras.moeve, 'all');

    await expect(customerCoupons(ametras)).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(all).not.toHaveBeenCalled();
  });
});

describe('checkCoupon', () => {
  it('answers what is left on a known coupon, in cents, and until when it is valid', async () => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');

    const result = await checkCoupon(ametras, { code: '880001' });

    expect(call).toHaveBeenCalledWith('checkCoupon', { couponNumber: '880001' });
    expect(result).toEqual({
      valid: true,
      status: 'active',
      value: { amount: 2500, currency: 'EUR' },
      initialValue: { amount: 5000, currency: 'EUR' },
      validUntil: '2027-12-31',
    });
  });

  it("checks a coupon from the customer's list by the number it is listed with", async () => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');
    const [listed] = await customerCoupons(ametras);

    const result = await checkCoupon(ametras, { code: listed!.code });

    expect(call).toHaveBeenCalledWith('checkCoupon', { couponNumber: '880001' });
    expect(result.valid).toBe(true);
  });

  it('sends the pin printed beside the number as the coupon code', async () => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');

    await checkCoupon(ametras, { code: '880001', pin: 'GIFT-2026' });

    expect(call).toHaveBeenCalledWith('checkCoupon', { couponNumber: '880001', couponCode: 'GIFT-2026' });
  });

  it('answers a coupon that cannot be redeemed as invalid, with its status', async () => {
    const ametras = context();
    vi.spyOn(ametras.moeve, 'call').mockResolvedValue({
      output: [{ assetCode: 'I', couponAmount: '5000', remainingAmount: '2500', effectiveDate: 20271231 }],
    } as never);

    expect(await checkCoupon(ametras, { code: 'GIFT-2026' })).toMatchObject({ valid: false, status: 'disabled' });
  });

  it('answers an unknown coupon as invalid', async () => {
    const ametras = context();
    vi.spyOn(ametras.moeve, 'call').mockRejectedValue(new AmetrasError('checkCoupon', 1333, [{ code: 1333, message: 'Invalid' }]));

    expect(await checkCoupon(ametras, { code: 'NOPE' })).toEqual({ valid: false });
  });

  it('answers an empty answer as invalid', async () => {
    const ametras = context();
    vi.spyOn(ametras.moeve, 'call').mockResolvedValue({ output: [] } as never);

    expect(await checkCoupon(ametras, { code: 'NOPE' })).toEqual({ valid: false });
  });

  it('passes on a failure to reach MÖVE and any other refusal', async () => {
    const ametras = context();
    const call = vi.spyOn(ametras.moeve, 'call');

    call.mockRejectedValueOnce(new AmetrasTransportError('checkCoupon', 'MÖVE could not be reached'));
    await expect(checkCoupon(ametras, { code: 'GIFT-2026' })).rejects.toBeInstanceOf(AmetrasTransportError);

    call.mockRejectedValueOnce(new AmetrasError('checkCoupon', 4000, []));
    await expect(checkCoupon(ametras, { code: 'GIFT-2026' })).rejects.toBeInstanceOf(AmetrasError);
  });
});

describe('issueCoupon', () => {
  const line = {
    couponNumber: 880100,
    pin: 'GIFT-XMAS',
    value: { amount: 2500, currency: 'EUR' },
    validUntil: '2029-12-31',
    customerNumber: CUSTOMER,
    description: 'Gift voucher',
  };

  it('creates the coupon with its value in the amount format of MÖVE', async () => {
    const config = configOf();
    const moeve = moeveClientOf(config);
    const call = vi.spyOn(moeve, 'call');

    await issueCoupon(moeve, config, line);

    expect(call).toHaveBeenCalledWith('createCoupon', {
      couponNumber: 880100,
      couponCode: 'GIFT-XMAS',
      couponAmount: '2500',
      effectiveDate: 20291231,
      numberOfCustomer: CUSTOMER,
      couponDescription: 'Gift voucher',
    });

    const withPoint = configOf({ amountsWithDecimalPoint: true });
    const moeveWithPoint = moeveClientOf(withPoint);
    const callWithPoint = vi.spyOn(moeveWithPoint, 'call');
    await issueCoupon(moeveWithPoint, withPoint, line);
    expect(callWithPoint).toHaveBeenCalledWith('createCoupon', expect.objectContaining({ couponAmount: '25.00' }));
  });

  it.each([
    ['another currency', { value: { amount: 2500, currency: 'CHF' } }, 'value'],
    ['no value', { value: { amount: 0, currency: 'EUR' } }, 'value'],
    ['a value that is not whole cents', { value: { amount: 25.5, currency: 'EUR' } }, 'value'],
    ['a coupon number that is not one', { couponNumber: 0 }, 'couponNumber'],
    ['a date that is not one', { validUntil: '31.12.2029' }, 'date'],
  ])('refuses %s before calling MÖVE', async (_, patch, field) => {
    const config = configOf();
    const moeve = moeveClientOf(config);
    const call = vi.spyOn(moeve, 'call');

    const error = await issueCoupon(moeve, config, { ...line, ...patch }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AmetrasValidationError);
    expect((error as AmetrasValidationError).field).toBe(field);
    expect(call).not.toHaveBeenCalled();
  });
});
