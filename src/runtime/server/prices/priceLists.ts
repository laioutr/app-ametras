import type { PriceList, ProductrClient } from '../productr/client';
import { ProductrError } from '../productr/productrError';
import { type AmetrasSettings, currencyOf } from '../settings';

/** Where MÖVE's prices go in Productr; a kind the settings name no list for is left out. */
export type PriceLists = Partial<Record<'regular' | 'sale' | 'recommended', PriceList>>;

const KINDS = [
  { kind: 'regular', setting: 'productrPriceList', label: 'Price list' },
  { kind: 'sale', setting: 'productrSalePriceList', label: 'Sale price list' },
  { kind: 'recommended', setting: 'productrRecommendedPriceList', label: 'Recommended price list' },
] as const;

/** The lists of the settings, or a failure that names all that does not fit. None where the settings name none. */
export async function readPriceLists(productr: ProductrClient, settings: AmetrasSettings): Promise<PriceLists> {
  const wanted = KINDS.map((one) => ({ ...one, key: settings[one.setting].trim() })).filter(({ key }) => key !== '');
  if (wanted.length === 0) return {};
  const lists = await productr.priceLists();
  const currency = currencyOf(settings);
  const problems: string[] = [];
  const found: PriceLists = {};
  for (const { kind, label, key } of wanted) {
    const list = lists.find((one) => one.key === key);
    if (list === undefined) problems.push(`Productr has no price list with the key ${key}, which the setting ${label} names.`);
    // A price on a list of another kind would be charged or shown wrongly.
    else if (list.kind !== kind) problems.push(`The price list ${key} in the setting ${label} is of the kind ${list.kind}, not ${kind}.`);
    else if (list.currency === currency) found[kind] = list;
    else problems.push(`The price list ${key} in the setting ${label} is in ${list.currency}, MÖVE trades in ${currency}.`);
  }
  if (problems.length > 0) throw new ProductrError(problems.join(' '));
  return found;
}
