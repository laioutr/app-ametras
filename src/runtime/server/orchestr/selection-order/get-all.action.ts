import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { SelectionOrderGetAllAction } from '../../../shared/tokens/selection-order';
import { isEnabled } from '../../lib/config';
import { selectionOrders } from '../../lib/selection-order';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(SelectionOrderGetAllAction, async ({ context: { ametras } }) => {
  if (!isEnabled(ametras.config, 'selectionOrders')) throw new AmetrasFeatureDisabledError('selectionOrders');
  return { selectionOrders: await selectionOrders(ametras) };
});
