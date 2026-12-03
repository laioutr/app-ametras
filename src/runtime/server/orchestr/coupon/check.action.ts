import { CouponCheckAction } from '../../../shared/tokens/coupon';
import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { isEnabled } from '../../lib/config';
import { checkCoupon } from '../../lib/coupon';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(CouponCheckAction, async ({ input, context: { ametras } }) => {
  if (!isEnabled(ametras.config, 'coupons')) throw new AmetrasFeatureDisabledError('coupons');
  return checkCoupon(ametras, input);
});
