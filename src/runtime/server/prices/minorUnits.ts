/** The digits of a currency's minor unit as ISO 4217 has them, and Productr with it, where they are not two. */
const OTHER_DIGITS = new Map<string, number>([
  ...'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF'.split(' ').map((code) => [code, 0] as const),
  ...'BHD IQD JOD KWD LYD OMR TND'.split(' ').map((code) => [code, 3] as const),
  ...'CLF UYW'.split(' ').map((code) => [code, 4] as const),
]);

const digitsOf = (currency: string) => OTHER_DIGITS.get(currency) ?? 2;

/** An amount as `19.99` in minor units; undefined for anything that is no price, and for one a currency has no coins for. */
export function minorUnitsOf(amount: string, currency: string): number | undefined {
  if (!/^\d{1,12}(?:\.\d{1,10})?$/.test(amount)) return undefined;
  // Shifted as a text, since 19.99 times 100 is less than 1999.
  const units = Number(`${amount}e${digitsOf(currency)}`);
  return units > 0 && Number.isInteger(units) ? units : undefined;
}

/** Minor units as a cell of an import. */
export const amountCell = (minorUnits: number, currency: string) => (minorUnits / 10 ** digitsOf(currency)).toFixed(digitsOf(currency));
