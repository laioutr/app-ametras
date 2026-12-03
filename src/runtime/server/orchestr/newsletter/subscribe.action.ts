import { SubscribeAction } from '@laioutr-core/canonical-types/newsletter';
import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { isEnabled } from '../../lib/config';
import { subscribeNewsletter } from '../../lib/newsletter';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(
  SubscribeAction,
  async ({ input, context: { ametras } }) => {
    if (!isEnabled(ametras.config, 'newsletter')) throw new AmetrasFeatureDisabledError('newsletter');
    return subscribeNewsletter(ametras, input);
  },
  // Below the default, so a dedicated newsletter app with double opt-in wins unless the project picks MÖVE.
  { order: -10 }
);
