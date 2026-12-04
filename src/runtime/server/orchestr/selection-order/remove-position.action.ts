import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { SelectionOrderRemovePositionAction } from '../../../shared/tokens/selection-order';
import { isEnabled } from '../../lib/config';
import { removeSelectionOrderPosition } from '../../lib/selection-order';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(SelectionOrderRemovePositionAction, async ({ input, context: { ametras } }) => {
  if (!isEnabled(ametras.config, 'selectionOrders')) throw new AmetrasFeatureDisabledError('selectionOrders');
  return removeSelectionOrderPosition(ametras, input.orderItemId);
});
