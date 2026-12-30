/** An amount or a quantity without its two decimals' point, or NaN where it is not written the way this MÖVE counts. */
export const digitsOf = (written = '', decimalPoint: boolean) =>
  (decimalPoint ? /^-?\d+\.\d{2}$/ : /^-?\d+$/).test(written) ? Number(written.replace('.', '')) : Number.NaN;
