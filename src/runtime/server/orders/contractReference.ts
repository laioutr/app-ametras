/** The numbers MÖVE gave an order. */
export interface ContractNumbers {
  numberOfSalesContract: number;
  typeOfSalesContract: number;
  numberOfCustomer: number;
}

/** What an order is acknowledged with in Checkoutr: all that finds it again in MÖVE. */
export const referenceOf = ({ numberOfSalesContract, typeOfSalesContract, numberOfCustomer }: ContractNumbers) =>
  `${numberOfSalesContract}-${typeOfSalesContract}-${numberOfCustomer}`;

/** The largest whole number MÖVE takes. */
const MAX_INT = 2_147_483_647;

export function contractNumbersOf(reference: string): ContractNumbers | undefined {
  const numbers = (/^(\d+)-(\d+)-(\d+)$/.exec(reference.trim()) ?? []).slice(1).map(Number);
  const [numberOfSalesContract, typeOfSalesContract, numberOfCustomer] = numbers;
  if (!numberOfSalesContract || typeOfSalesContract === undefined || !numberOfCustomer) return undefined;
  if (numbers.some((number) => number > MAX_INT)) return undefined;
  return { numberOfSalesContract, typeOfSalesContract, numberOfCustomer };
}
