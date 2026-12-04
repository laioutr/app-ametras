import { AddressPostcodesAction } from '../../../shared/tokens/address';
import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { lookupPostcodes } from '../../lib/address';
import { isEnabled } from '../../lib/config';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(AddressPostcodesAction, async ({ input, context: { ametras } }) => {
  if (!isEnabled(ametras.config, 'addressLookup')) throw new AmetrasFeatureDisabledError('addressLookup');
  return lookupPostcodes(ametras, input);
});
