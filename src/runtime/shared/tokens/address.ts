import { z } from 'zod/v4';
import { defineActionToken } from '@laioutr-core/core-types/orchestr';

const Country = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/)
  .optional()
  .meta({
    description:
      'Two-letter country code, a key of the `codeMappings.country` setting; the `addressLookup.defaultCountry` setting when absent.',
  });

// Two characters at least, so no request lists the places or streets of a whole country.
const Query = z.string().trim().min(2).max(40);

/**
 * Postcodes and their places for what a visitor has typed so far: a query that starts with a digit searches postcodes,
 * any other places. One page of MÖVE's answer, each postcode and place once.
 *
 * Open to guests and backed by MÖVE master data, so the project must rate-limit it per client; the app does not.
 */
export const AddressPostcodesAction = defineActionToken('ametras/address/postcodes', {
  input: z.object({
    query: Query.meta({ description: 'The beginning of a postcode or of a place name.' }),
    country: Country,
  }),
  output: z.object({ postcodes: z.array(z.object({ postcode: z.string(), city: z.string() })) }),
});

/**
 * Streets of a postcode that begin with what a visitor has typed so far, each once, from one page of MÖVE's answer.
 *
 * Open to guests and backed by MÖVE master data, so the project must rate-limit it per client; the app does not.
 */
export const AddressStreetsAction = defineActionToken('ametras/address/streets', {
  input: z.object({
    postcode: z.string().trim().min(3).max(10),
    query: Query.meta({ description: 'The beginning of a street name.' }),
    country: Country,
  }),
  output: z.object({ streets: z.array(z.string()) }),
});
