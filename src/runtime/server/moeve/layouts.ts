export type FixedLayout = readonly { name: string; from: number; to: number; type: 'A' | 'N' }[];

// Dummy fields are one fixed-width string; positions are 1-based and inclusive, as the documentation counts.
// Free-text and flag fields are 'A'; counters, amounts and dates are 'N'.

export const setMeansOfPaymentDummy = [
  { name: 'externalOrderNumber', from: 55, to: 89, type: 'A' },
  { name: 'agreedDeposit', from: 91, to: 99, type: 'N' },
  { name: 'depositDate', from: 100, to: 107, type: 'N' },
  { name: 'klarnaReservation', from: 120, to: 155, type: 'A' },
  { name: 'klarnaPaymentTerm', from: 156, to: 156, type: 'A' },
  { name: 'nfvFlag', from: 160, to: 160, type: 'A' },
  { name: 'welcomeMail', from: 161, to: 161, type: 'A' },
  { name: 'overwritePaymentTerms', from: 162, to: 162, type: 'A' },
  { name: 'chfRate', from: 163, to: 169, type: 'N' },
  { name: 'paidChf', from: 170, to: 179, type: 'N' },
] as const satisfies FixedLayout;

export const createCustomerDummy = [
  { name: 'customerType', from: 21, to: 22, type: 'A' },
  { name: 'taxNumber2', from: 23, to: 32, type: 'A' },
  { name: 'taxNumber3', from: 33, to: 40, type: 'A' },
  { name: 'guest', from: 41, to: 41, type: 'A' },
] as const satisfies FixedLayout;

export const createSalesContractPositionExt01Dummy = [
  { name: 'discountType', from: 3, to: 4, type: 'A' },
  { name: 'setMainItemNumber', from: 5, to: 11, type: 'N' },
  { name: 'setMainVersion', from: 12, to: 13, type: 'N' },
  { name: 'setOccurrence', from: 14, to: 14, type: 'N' },
  { name: 'setItemCount', from: 15, to: 16, type: 'N' },
  { name: 'textBlock', from: 17, to: 21, type: 'A' },
  { name: 'deliveryFlag', from: 22, to: 22, type: 'A' },
  { name: 'articleDefinition', from: 23, to: 23, type: 'A' },
  { name: 'shippingCosts', from: 24, to: 32, type: 'N' },
] as const satisfies FixedLayout;

export const changeNewsletterFlagDummy = [
  { name: 'channel01', from: 1, to: 2, type: 'A' },
  { name: 'channel02', from: 3, to: 4, type: 'A' },
  { name: 'channel03', from: 5, to: 6, type: 'A' },
  { name: 'channel04', from: 7, to: 8, type: 'A' },
  { name: 'channel05', from: 9, to: 10, type: 'A' },
  { name: 'channel06', from: 11, to: 12, type: 'A' },
  { name: 'channel07', from: 13, to: 14, type: 'A' },
  { name: 'channel08', from: 15, to: 16, type: 'A' },
  { name: 'channel09', from: 17, to: 18, type: 'A' },
  { name: 'channel10', from: 19, to: 20, type: 'A' },
] as const satisfies FixedLayout;

export const changeCustomerDummy = [{ name: 'customerType', from: 1, to: 2, type: 'A' }] as const satisfies FixedLayout;
