/** The numbers MÖVE gave an order. */
export interface ContractNumbers {
  numberOfSalesContract: number;
  typeOfSalesContract: number;
  numberOfCustomer: number;
}

/** What an order is acknowledged with in Checkoutr: all that finds it again in MÖVE. */
export const referenceOf = ({ numberOfSalesContract, typeOfSalesContract, numberOfCustomer }: ContractNumbers) =>
  `${numberOfSalesContract}-${typeOfSalesContract}-${numberOfCustomer}`;

export function contractNumbersOf(reference: string): ContractNumbers | undefined {
  const [, contract, type, customer] = /^(\d+)-(\d+)-(\d+)$/.exec(reference.trim()) ?? [];
  if (!contract) return undefined;
  return { numberOfSalesContract: Number(contract), typeOfSalesContract: Number(type), numberOfCustomer: Number(customer) };
}
