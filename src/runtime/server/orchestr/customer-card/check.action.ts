import { CustomerCardCheckAction } from '../../../shared/tokens/customer-card';
import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { isEnabled } from '../../lib/config';
import { checkCustomerCard } from '../../lib/customer-card';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(CustomerCardCheckAction, async ({ input, context: { ametras } }) => {
  if (!isEnabled(ametras.config, 'customerCard')) throw new AmetrasFeatureDisabledError('customerCard');
  return checkCustomerCard(ametras, input.cardId);
});
