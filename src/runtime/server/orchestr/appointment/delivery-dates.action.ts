import { AppointmentDeliveryDatesAction } from '../../../shared/tokens/appointment';
import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { deliveryDates } from '../../lib/appointment';
import { isEnabled } from '../../lib/config';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(AppointmentDeliveryDatesAction, async ({ input, context: { ametras } }) => {
  if (!isEnabled(ametras.config, 'appointments')) throw new AmetrasFeatureDisabledError('appointments');
  return deliveryDates(ametras, input);
});
