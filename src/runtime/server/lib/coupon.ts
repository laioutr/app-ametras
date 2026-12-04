import type { AmetrasConfig } from './config';
import type { AmetrasContext } from './customer-orders';
import type { CouponCheckAction, CustomerCoupon } from '../../shared/tokens/coupon';
import type { MoeveClient, OutputCheckCoupon, OutputFetchCustomerCoupons } from '../moeve';
import type { Money } from '@laioutr-core/core-types/common';
import type { ActionTokenInputOf, ActionTokenOutputOf } from '@laioutr-core/core-types/orchestr';
import {
  AmetrasError,
  AmetrasValidationError,
  dateFromMoeve,
  dateToMoeve,
  moeveDateAt,
  moneyFromMoeve,
  moneyToMoeve,
  toMoeveText,
} from '../moeve';

type CouponConfig = Pick<AmetrasConfig, 'currency' | 'amountsWithDecimalPoint' | 'codeMappings'>;

const warn = (message: string) => console.warn(`[ametras] coupons: ${message}`);

/** MÖVE codes for a coupon number it does not know. */
export const COUPON_NOT_FOUND_CODES: ReadonlySet<number> = new Set([1333]);

const FALLBACK_KIND = 'gift-card';

/** The kind of a coupon by its MÖVE type; the type values are undocumented, so an unmapped one reads as a gift card. */
export const couponKindOf = (
  type: string | undefined,
  couponNumber: string,
  config: Pick<AmetrasConfig, 'codeMappings'>
): { kind: string; kindLabel?: string } => {
  const code = type?.trim();
  if (!code) return { kind: FALLBACK_KIND };
  const kinds = config.codeMappings?.couponType ?? {};
  if (Object.hasOwn(kinds, code)) return { kind: kinds[code]! };
  warn(`coupon ${couponNumber} has the type "${code}", which codeMappings.couponType does not map; it reads as ${FALLBACK_KIND}.`);
  return { kind: FALLBACK_KIND, kindLabel: code };
};

/**
 * A mapped asset code other than `active` decides; otherwise nothing left means redeemed, a past last day expired, and
 * the rest active. An asset code the mapping lacks makes the status unknown rather than a guess.
 */
export const couponStatusOf = (
  coupon: { code: string; assetCode?: string; balance: Money; validUntil?: string },
  config: Pick<AmetrasConfig, 'codeMappings'>,
  today: string
): { status: string; statusLabel?: string } => {
  const assetCode = coupon.assetCode?.trim();
  if (assetCode) {
    const statuses = config.codeMappings?.couponStatus ?? {};
    if (!Object.hasOwn(statuses, assetCode)) {
      warn(`coupon ${coupon.code} has the asset code "${assetCode}", which codeMappings.couponStatus does not map; its status is unknown.`);
      return { status: 'unknown', statusLabel: assetCode };
    }
    if (statuses[assetCode] !== 'active') return { status: statuses[assetCode]! };
  }
  if (coupon.balance.amount <= 0) return { status: 'redeemed' };
  if (coupon.validUntil !== undefined && coupon.validUntil < today) return { status: 'expired' };
  return { status: 'active' };
};

/** What is left on a coupon; without MÖVE's remaining amount, the amount less what was redeemed. */
const balanceOf = (
  coupon: Pick<OutputCheckCoupon, 'couponAmount' | 'redeemAmount' | 'remainingAmount'>,
  config: CouponConfig
): { balance?: Money; initialValue?: Money } => {
  const initialValue = moneyFromMoeve(coupon.couponAmount, config);
  const remaining = moneyFromMoeve(coupon.remainingAmount, config);
  if (remaining) return { balance: remaining, initialValue };
  if (!initialValue) return {};
  const redeemed = moneyFromMoeve(coupon.redeemAmount, config)?.amount ?? 0;
  return { balance: { amount: initialValue.amount - redeemed, currency: initialValue.currency }, initialValue };
};

const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

/** One row of the customer's coupons; throws on a row it cannot read, which the caller leaves out. */
export const customerCouponOf = (row: OutputFetchCustomerCoupons, config: CouponConfig, today: string): CustomerCoupon => {
  const code = String(row.couponNumber);
  const { balance, initialValue } = balanceOf(row, config);
  if (!balance) throw new AmetrasValidationError('remainingAmount', `coupon ${code} carries no amount`);
  return defined({
    code,
    value: balance,
    initialValue,
    issuedOn: dateFromMoeve(row.issueDate),
    ...couponKindOf(row.couponType, code, config),
    ...couponStatusOf({ code, balance }, config, today),
  });
};

const todayInMoeve = () => moeveDateAt(new Date());

/** The signed-in customer's coupons, every page of them; MÖVE's "no coupon" answer is an empty list. */
export const customerCoupons = async (ametras: AmetrasContext): Promise<CustomerCoupon[]> => {
  const numberOfCustomer = await ametras.customerNumber();
  const rows = await ametras.moeve.all('fetchCustomerCoupons', { numberOfCustomer });
  const today = todayInMoeve();
  return rows.flatMap((row) => {
    // MÖVE pads pages with empty rows, which carry no coupon number.
    if (!row.couponNumber) return [];
    try {
      return [customerCouponOf(row, ametras.config, today)];
    } catch (error) {
      warn(`left out coupon ${row.couponNumber}: ${(error as Error)?.message ?? String(error)}`);
      return [];
    }
  });
};

/** Checks a coupon without holding anything back; MÖVE settles it when the order is handed over. */
export const checkCoupon = async (
  ametras: AmetrasContext,
  input: ActionTokenInputOf<typeof CouponCheckAction>
): Promise<ActionTokenOutputOf<typeof CouponCheckAction>> => {
  let answer: OutputCheckCoupon | undefined;
  try {
    // The voucher number identifies the coupon, as it does in the customer's list; a pin is MÖVE's coupon code.
    answer = (await ametras.moeve.call('checkCoupon', defined({ couponNumber: input.code, couponCode: input.pin }))).output[0];
  } catch (error) {
    if (error instanceof AmetrasError && COUPON_NOT_FOUND_CODES.has(error.code)) return { valid: false };
    throw error;
  }
  if (!answer) return { valid: false };

  const { balance, initialValue } = balanceOf(answer, ametras.config);
  if (!balance) throw new AmetrasValidationError('remainingAmount', 'MÖVE answered the coupon check without an amount');
  const validUntil = dateFromMoeve(answer.effectiveDate);
  // Whoever holds the number can spend the coupon, so a log names it by its last characters only.
  const named = input.code.length >= 8 ? `ending in ${input.code.slice(-3)}` : 'with a short code';
  const state = couponStatusOf({ code: named, assetCode: answer.assetCode, balance, validUntil }, ametras.config, todayInMoeve());
  return defined({ valid: state.status === 'active', value: balance, initialValue, validUntil, ...state });
};

/** A sold voucher as the order handover passes it on. */
export interface CouponLine {
  couponNumber: number;
  /** A second secret printed beside the number, which MÖVE stores as the coupon code. */
  pin?: string;
  value: Money;
  validUntil: string;
  customerNumber: number;
  description?: string;
}

/**
 * Issues a voucher in MÖVE. Server-only: it mints value, so it runs where the order handover has proven the voucher was
 * bought, never on a visitor's request.
 */
export const issueCoupon = async (moeve: MoeveClient, config: CouponConfig, line: CouponLine): Promise<void> => {
  if (!Number.isSafeInteger(line.couponNumber) || line.couponNumber <= 0) {
    throw new AmetrasValidationError('couponNumber', `coupon number ${line.couponNumber} is not a positive whole number`);
  }
  if (line.value.currency !== config.currency) {
    throw new AmetrasValidationError(
      'value',
      `coupon ${line.couponNumber} is in ${line.value.currency}, MÖVE trades in ${config.currency}`
    );
  }
  if (!Number.isSafeInteger(line.value.amount) || line.value.amount <= 0) {
    throw new AmetrasValidationError('value', `coupon ${line.couponNumber} must be worth a positive whole number of cents`);
  }
  await moeve.call(
    'createCoupon',
    defined({
      couponNumber: line.couponNumber,
      couponCode: line.pin,
      couponAmount: moneyToMoeve(line.value, config),
      effectiveDate: dateToMoeve(line.validUntil),
      numberOfCustomer: line.customerNumber,
      couponDescription: line.description === undefined ? undefined : toMoeveText(line.description),
    })
  );
};
