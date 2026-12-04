import { CouponCustomerCouponsAction } from '../../../shared/tokens/coupon';
import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { isEnabled } from '../../lib/config';
import { customerCoupons } from '../../lib/coupon';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(CouponCustomerCouponsAction, async ({ context: { ametras } }) => {
  if (!isEnabled(ametras.config, 'coupons')) throw new AmetrasFeatureDisabledError('coupons');
  return { coupons: await customerCoupons(ametras) };
});
