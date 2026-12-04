import { z } from 'zod/v4';
import { CalendarDate, Money } from '@laioutr-core/core-types/common';
import { defineActionToken } from '@laioutr-core/core-types/orchestr';

export const WELL_KNOWN_COUPON_KINDS = ['gift-card', 'reward', 'store-credit'] as const;

export const WELL_KNOWN_COUPON_STATUSES = ['active', 'not-yet-active', 'redeemed', 'expired', 'disabled'] as const;

const CouponState = {
  kind: z.string().meta({ description: `One of ${WELL_KNOWN_COUPON_KINDS.join(', ')}, or a kind the retailer maps.` }),
  kindLabel: z.string().optional().meta({ description: 'The MÖVE coupon type, when no mapping names it.' }),
  status: z.string().meta({ description: `One of ${WELL_KNOWN_COUPON_STATUSES.join(', ')}, or unknown.` }),
  statusLabel: z.string().optional().meta({ description: 'The MÖVE code, when no mapping names it.' }),
};

const CustomerCouponSchema = z.object({
  code: z.string().meta({ description: "MÖVE's voucher number, which `ametras/coupon/check` takes as its `code`." }),
  value: Money.meta({ description: 'What is left to spend.' }),
  initialValue: Money.optional(),
  issuedOn: CalendarDate.optional(),
  validUntil: CalendarDate.optional(),
  ...CouponState,
});

/**
 * The signed-in customer's coupons; none is a normal answer.
 *
 * @throws UnauthenticatedError for a guest.
 */
export const CouponCustomerCouponsAction = defineActionToken('ametras/coupon/customer-coupons', {
  output: z.object({ coupons: z.array(CustomerCouponSchema) }),
});

/**
 * Whether a coupon can be redeemed, and what is left on it. It is only checked: MÖVE settles it when the order is handed
 * over, and holds nothing back in between. An unknown voucher number is `valid: false`.
 *
 * Open to guests, and it answers the spendable balance of any number it is given, so the project must rate-limit it per
 * client; the app does not.
 */
export const CouponCheckAction = defineActionToken('ametras/coupon/check', {
  input: z.object({
    code: z.string().trim().min(1).meta({ description: 'The voucher number, as printed and as `customer-coupons` lists it.' }),
    pin: z
      .string()
      .trim()
      .min(1)
      .optional()
      .meta({ description: 'A second code printed beside the number, where the voucher carries one.' }),
  }),
  output: z.object({
    valid: z.boolean().meta({ description: 'MÖVE knows the coupon and it can be redeemed now.' }),
    value: Money.optional(),
    initialValue: Money.optional(),
    validUntil: CalendarDate.optional(),
    status: CouponState.status.optional(),
    statusLabel: CouponState.statusLabel,
  }),
});

export type CustomerCoupon = z.infer<typeof CustomerCouponSchema>;
