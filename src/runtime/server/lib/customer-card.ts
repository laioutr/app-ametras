import { defaultStoreKeyOf } from './config';
import { InvalidFieldError } from '@laioutr-core/canonical-types/ecommerce';
import type { AmetrasConfig } from './config';
import type { AmetrasContext } from './customer-orders';
import type { CustomerCardCreateAction } from '../../shared/tokens/customer-card';
import type { ActionTokenInputOf, ActionTokenOutputOf } from '@laioutr-core/core-types/orchestr';
import { AmetrasError, dateToMoeve } from '../moeve';

const warn = (message: string) => console.warn(`[ametras] customer card: ${message}`);

const CARD_NUMBER = /^\d{1,17}$/;

/** A card number stays text: 17 digits exceed what a number holds exactly. */
export const cardNumberOf = (raw: string): string => {
  const number = raw.trim();
  if (!CARD_NUMBER.test(number)) throw new InvalidFieldError('INVALID_FORMAT', ['cardId']);
  return number;
};

// The schema types the card number xs:int; the request writer accepts digits for it, so the full number reaches MÖVE.
const asDigits = (cardNumber: string) => cardNumber as unknown as number;

/** Whether MÖVE knows the card. The holder MÖVE answers with stays here, since anyone can ask about any number. */
export const checkCustomerCard = async (ametras: AmetrasContext, cardId: string): Promise<{ valid: boolean }> => {
  const customerCardNumber = cardNumberOf(cardId);
  const { output } = await ametras.moeve.call('checkCustomerCardId', { customerCardNumber: asDigits(customerCardNumber) });
  return { valid: (output[0]?.countOfCustomerCards ?? 0) > 0 };
};

/** The customer's home store when the retailer lists it, else the default store. */
export const cardStoreKeyOf = (config: AmetrasConfig, storeKey: number | undefined): number => {
  if (storeKey !== undefined) {
    if (config.stores?.some((store) => store.key === storeKey)) return storeKey;
    warn(`store ${storeKey} is not one of the configured stores; the card is booked to the default store.`);
  }
  return defaultStoreKeyOf(config);
};

// `createCustomerCard002` names the new number `numberOfCustomerCard`; the documented operation returns it from service
// version 5.3 on, under a name the reference schema does not show, so both spellings MÖVE uses for a card number are read.
const newCardNumberOf = (answer: Record<string, unknown> | undefined): string | undefined => {
  for (const field of ['numberOfCustomerCard', 'customerCardNumber']) {
    // MÖVE answers fields its schema does not type as text.
    const text = typeof answer?.[field] === 'string' ? answer[field].trim() : '';
    if (CARD_NUMBER.test(text)) return text;
  }
  return undefined;
};

export const createCustomerCard = async (
  ametras: AmetrasContext,
  input: ActionTokenInputOf<typeof CustomerCardCreateAction>
): Promise<ActionTokenOutputOf<typeof CustomerCardCreateAction>> => {
  // MÖVE has no field for the terms, so the caller records them; a card without accepted terms is never issued.
  if (!input.acceptedTermsVersion?.trim()) throw new InvalidFieldError('MISSING', ['acceptedTermsVersion']);
  const { config, moeve } = ametras;
  const dateOfBirth = dateToMoeve(input.dateOfBirth);
  const numberOfCustomer = await ametras.customerNumber();
  const operation = config.customerCard.createOperation;

  const { output } = await moeve.call(operation, {
    dateOfBirth,
    numberOfCustomer,
    storeKey: cardStoreKeyOf(config, input.storeKey),
    typeOfMedium: config.customerCard.medium,
    typeOfOrigin: config.customerCard.origin,
  });
  const answer = output[0] as Record<string, unknown> | undefined;
  if (typeof answer?.success === 'string' && answer.success.trim().toUpperCase() === 'N') {
    throw new AmetrasError(operation, 0, [{ code: 0, message: `MÖVE answered ${operation} with Success N and issued no card` }]);
  }
  const cardNumber = newCardNumberOf(answer);
  if (cardNumber === undefined) warn(`MÖVE issued a card through ${operation} but returned no card number.`);
  return cardNumber === undefined ? {} : { cardNumber };
};
