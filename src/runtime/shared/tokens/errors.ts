import { NotFoundError } from '@ebec/http';
import type { AmetrasFeature } from '../config';

/**
 * Thrown by an action whose MÖVE feature the retailer has switched off in the app settings.
 *
 * @public
 */
export class AmetrasFeatureDisabledError extends NotFoundError {
  declare data: { feature: AmetrasFeature };
  static readonly code = 'AMETRAS_FEATURE_DISABLED';

  constructor(feature: AmetrasFeature) {
    super({
      message: `The MÖVE feature "${feature}" is switched off.`,
      code: AmetrasFeatureDisabledError.code,
      data: { feature },
    });
    this.name = 'AmetrasFeatureDisabledError';
  }
}
