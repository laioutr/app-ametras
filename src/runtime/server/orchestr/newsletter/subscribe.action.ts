import { SubscribeAction } from '@laioutr-core/canonical-types/newsletter';
import { subscribeNewsletter } from '../../lib/newsletter';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(
  SubscribeAction,
  // subscribeNewsletter refuses while the feature is off, which it is unless the retailer switches it on.
  async ({ input, context: { ametras } }) => subscribeNewsletter(ametras, input),
  // Below the default, so a dedicated newsletter app with double opt-in wins unless the project picks MÖVE.
  { order: -10 }
);
