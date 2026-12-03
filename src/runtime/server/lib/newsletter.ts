import { isEnabled } from './config';
import { InvalidFieldError } from '@laioutr-core/canonical-types/ecommerce';
import type { AmetrasConfig } from './config';
import type { AmetrasContext } from './customer-orders';
import type { InputChangeNewsletterFlag } from '../moeve';
import type { SubscribeAction } from '@laioutr-core/canonical-types/newsletter';
import type { ActionTokenInputOf, ActionTokenOutputOf } from '@laioutr-core/core-types/orchestr';
import { AmetrasFeatureDisabledError, NewsletterEmailUnknownError } from '../../shared/tokens/errors';
import { AmetrasError, changeNewsletterFlagDummy, encodeFixed } from '../moeve';

/** MÖVE's code for an email address no customer record carries. */
export const NEWSLETTER_EMAIL_UNKNOWN_CODE = 7026;

/** MÖVE's code for an email address it does not accept. */
export const NEWSLETTER_EMAIL_INVALID_CODE = 1987;

/** The error a MÖVE refusal of the newsletter flag answers as; anything else, a transport error included, stays as it is. */
export const newsletterErrorOf = (error: unknown): unknown => {
  if (!(error instanceof AmetrasError)) return error;
  if (error.code === NEWSLETTER_EMAIL_UNKNOWN_CODE) return new NewsletterEmailUnknownError(error.code);
  if (error.code === NEWSLETTER_EMAIL_INVALID_CODE) return new InvalidFieldError('INVALID_FORMAT', ['email']);
  return error;
};

const channelValues = (channels: readonly string[]): Record<string, string> =>
  Object.fromEntries(channels.map((code, index) => [`channel${String(index + 1).padStart(2, '0')}`, code]));

/** The address goes as it is: transliterating it would flag someone else's. */
export const newsletterFlagInputOf = (
  email: string,
  config: Pick<AmetrasConfig, 'newsletter'>
): Pick<InputChangeNewsletterFlag, 'eMail' | 'newsletterFlag' | 'dummy'> => ({
  eMail: email.trim(),
  newsletterFlag: config.newsletter.flag,
  ...(config.newsletter.channels.length ?
    { dummy: encodeFixed(changeNewsletterFlagDummy, channelValues(config.newsletter.channels)) }
  : {}),
});

/**
 * Sets MÖVE's newsletter flag on the customer record of an email address. MÖVE neither confirms the address nor creates a
 * subscriber, and cannot tell a first subscription from a repeated one, so every success answers `success`.
 */
export const subscribeNewsletter = async (
  ametras: AmetrasContext,
  input: ActionTokenInputOf<typeof SubscribeAction>
): Promise<ActionTokenOutputOf<typeof SubscribeAction>> => {
  if (!isEnabled(ametras.config, 'newsletter')) throw new AmetrasFeatureDisabledError('newsletter');
  let success: string | undefined;
  try {
    success = (await ametras.moeve.call('changeNewsletterFlag', newsletterFlagInputOf(input.email, ametras.config))).output[0]?.success;
  } catch (error) {
    throw newsletterErrorOf(error);
  }
  if (success?.trim().toUpperCase() === 'N') {
    // The address is personal data and stays out of the log.
    console.warn('[ametras] newsletter: MÖVE answered changeNewsletterFlag with Success N and set no flag.');
    return { status: 'error' };
  }
  return { status: 'success' };
};
