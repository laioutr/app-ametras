/* eslint-disable max-classes-per-file -- the app's error classes are imported from one module by the frontend */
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

/**
 * Thrown by `newsletter/subscribe` when MÖVE knows no customer by the email address (MÖVE code 7026): MÖVE flags the
 * newsletter on an existing customer record and creates none.
 *
 * @public
 */
export class NewsletterEmailUnknownError extends NotFoundError {
  declare data: { moeveCode: number };
  static readonly code = 'AMETRAS_NEWSLETTER_EMAIL_UNKNOWN';

  constructor(moeveCode: number) {
    super({
      message: 'MÖVE knows no customer by this email address, so it cannot flag the newsletter.',
      code: NewsletterEmailUnknownError.code,
      data: { moeveCode },
    });
    this.name = 'NewsletterEmailUnknownError';
  }
}
