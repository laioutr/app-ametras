import { AddressStreetsAction } from '../../../shared/tokens/address';
import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { lookupStreets } from '../../lib/address';
import { isEnabled } from '../../lib/config';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(AddressStreetsAction, async ({ input, context: { ametras } }) => {
  if (!isEnabled(ametras.config, 'addressLookup')) throw new AmetrasFeatureDisabledError('addressLookup');
  return lookupStreets(ametras, input);
});
