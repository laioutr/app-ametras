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

/**
 * The customer number of the request, asked for once and only when orchestr says the output reaches this visitor alone.
 * Any other audience, an absent one included, may reach a shared cache or another visitor, so it is answered as signed out.
 */
export const customerNumberFor = (hooks: NitroApp['hooks'], event: H3Event, audience: string | undefined): (() => Promise<number>) => {
  let customer: Promise<number> | undefined;
  return () => (customer ??= audience === 'visitor' ? resolveCustomerNumber(hooks, event) : Promise.reject(new UnauthenticatedError()));
};
