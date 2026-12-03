import { UnauthenticatedError } from '@laioutr-core/canonical-types/ecommerce';
import type { H3Event } from 'h3';
import type { NitroApp } from 'nitropack/types';

/**
 * Asks the project's identity provider, through the bail hook `ametras:customer:resolve`, for the MÖVE customer number of
 * the visitor behind `event`. No answer means a guest.
 */
export const resolveCustomerNumber = async (hooks: NitroApp['hooks'], event: H3Event): Promise<number> => {
  const result: { value?: number } = {};
  await hooks.callHook('ametras:customer:resolve', { event, result });
  const { value } = result;
  if (value === undefined) throw new UnauthenticatedError();
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    console.warn(
      `[ametras] ametras:customer:resolve: the identity provider set a customer number of type ${typeof value} that is not a positive integer; the visitor is treated as signed out.`
    );
    throw new UnauthenticatedError();
  }
  return value;
};
