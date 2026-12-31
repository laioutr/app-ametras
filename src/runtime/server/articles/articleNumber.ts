import { type Node, textOf } from '../moeve/envelope';

/** An article's number and version as its SKU: `0001234-01`. Undefined where MÖVE's cannot be read. */
export function skuOf({ articleNumber, articleVersion }: Node): string | undefined {
  const number = textOf(articleNumber).trim();
  const version = textOf(articleVersion).trim() || '0';
  if (!/^\d{1,7}$/.test(number) || !/^\d{1,2}$/.test(version)) return undefined;
  return `${number.padStart(7, '0')}-${version.padStart(2, '0')}`;
}
