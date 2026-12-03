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
  code: z.string().meta({ description: "MÖVE's coupon number." }),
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
 * over, and holds nothing back in between. An unknown code is `valid: false`.
 */
export const CouponCheckAction = defineActionToken('ametras/coupon/check', {
  input: z.object({
    code: z.string().trim().min(1),
    pin: z.string().trim().min(1).optional().meta({ description: 'The coupon number, where the coupon carries one beside its code.' }),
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
