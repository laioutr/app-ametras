import type { Money, OrderTax } from '../checkoutr/client';

/** What the buyer paid, tax included, in minor units. */
export function grossOf(value: Money, taxes: readonly OrderTax[], pricesIncludeTax: boolean): number {
  const sum = (amountOf: (tax: OrderTax) => number) => taxes.reduce((total, tax) => total + amountOf(tax), 0);
  return pricesIncludeTax ? value.amount - sum(({ relieved }) => relieved?.amount ?? 0) : value.amount + sum(({ amount }) => amount.amount);
}

/** Equal prices of `units` that add up to the amount, to the cent: 10.00 for 3 is 1 × 3.34 and 2 × 3.33. */
export function unitPrices(amount: number, units: number): { quantity: number; price: number }[] {
  const price = Math.floor(amount / units);
  const dearer = amount - price * units;
  return [
    { quantity: dearer, price: price + 1 },
    { quantity: units - dearer, price },
  ].filter(({ quantity }) => quantity > 0);
}
