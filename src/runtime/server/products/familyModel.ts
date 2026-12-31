import type { Attribute, ProductrClient } from '../productr/client';
import { sameKey } from '../articles/words';
import { ProductrError } from '../productr/productrError';

/** The family new products are made in, as the settings name it. */
export interface FamilyModel {
  key: string;
  /** By `sameKey`. */
  attributes: ReadonlyMap<string, Attribute>;
}

/** The family of the settings, or a failure that says what is missing in Productr. */
export async function readFamily(productr: ProductrClient, key: string): Promise<FamilyModel> {
  const id = await productr.familyId(key);
  if (id === undefined) {
    throw new ProductrError(`Productr has no family with the key ${key}, which the settings name. Make it there or correct the setting.`);
  }
  const { attributes, attributesMore } = await productr.family(id);
  if (attributesMore) throw new ProductrError('The family of the settings has more attributes than Productr hands out at once.');
  return { key, attributes: new Map(attributes.map((attribute) => [sameKey(attribute.key), attribute])) };
}
