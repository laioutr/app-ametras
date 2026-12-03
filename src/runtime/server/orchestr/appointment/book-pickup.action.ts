import { AppointmentBookPickupAction } from '../../../shared/tokens/appointment';
import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { bookPickup } from '../../lib/appointment';
import { isEnabled } from '../../lib/config';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(AppointmentBookPickupAction, async ({ input, context: { ametras } }) => {
  if (!isEnabled(ametras.config, 'appointments')) throw new AmetrasFeatureDisabledError('appointments');
  await bookPickup(ametras, input);
});
