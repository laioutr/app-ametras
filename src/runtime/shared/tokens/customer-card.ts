import { z } from 'zod/v4';
import { CalendarDate } from '@laioutr-core/core-types/common';
import { defineActionToken } from '@laioutr-core/core-types/orchestr';

/**
 * Whether MÖVE knows the customer card. Open to guests, so it answers nothing but validity: whoever can guess a number
 * must learn nothing about its holder.
 *
 * @throws InvalidFieldError when `cardId` is not a card number.
 */
export const CustomerCardCheckAction = defineActionToken('ametras/customer-card/check', {
  input: z.object({ cardId: z.string().meta({ description: 'The card number, up to 17 digits.' }) }),
  output: z.object({ valid: z.boolean() }),
});

/**
 * Issues a customer card to the signed-in customer. Every call creates another card in MÖVE, a plastic one included when
 * the medium is `P`, so the project must gate it, for example offer it only to customers without a card, and rate-limit
 * it per client; the app keeps no record of cards issued.
 *
 * @throws UnauthenticatedError for a guest.
 * @throws InvalidFieldError when the accepted terms version is missing.
 */
export const CustomerCardCreateAction = defineActionToken('ametras/customer-card/create', {
  input: z.object({
    dateOfBirth: CalendarDate,
    storeKey: z
      .number()
      .int()
      .optional()
      .meta({ description: "The customer's home store; the default store when it is not one of the retailer's." }),
    acceptedTermsVersion: z.string().trim().min(1).meta({
      description: 'The version of the card terms the customer accepted. MÖVE does not store it, so the caller records it.',
    }),
  }),
  output: z.object({
    cardNumber: z.string().optional().meta({ description: 'Absent when the MÖVE installation does not return the new number.' }),
  }),
});
