import { AppointmentBookDeliveryAction } from '../../../shared/tokens/appointment';
import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { bookDelivery } from '../../lib/appointment';
import { isEnabled } from '../../lib/config';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(AppointmentBookDeliveryAction, async ({ input, context: { ametras } }) => {
  if (!isEnabled(ametras.config, 'appointments')) throw new AmetrasFeatureDisabledError('appointments');
  await bookDelivery(ametras, input);
});
