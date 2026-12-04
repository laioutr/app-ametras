import { AmetrasFeatureDisabledError } from '../../../shared/tokens/errors';
import { SelectionOrderConfirmAction } from '../../../shared/tokens/selection-order';
import { isEnabled } from '../../lib/config';
import { confirmSelectionOrder } from '../../lib/selection-order';
import { defineAmetrasAction } from '../../middleware/defineAmetras';

export default defineAmetrasAction(SelectionOrderConfirmAction, async ({ input, context: { ametras } }) => {
  if (!isEnabled(ametras.config, 'selectionOrders')) throw new AmetrasFeatureDisabledError('selectionOrders');
  return confirmSelectionOrder(ametras, input.orderId);
});
