import { CustomerCardCreateAction } from '../../../shared/tokens/customer-card';
import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { isEnabled } from '../../lib/config';
import { createCustomerCard } from '../../lib/customer-card';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(CustomerCardCreateAction, async ({ input, context: { ametras } }) => {
  if (!isEnabled(ametras.config, 'customerCard')) throw new AmetrasFeatureDisabledError('customerCard');
  return createCustomerCard(ametras, input);
});
