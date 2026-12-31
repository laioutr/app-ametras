import type { FamilyModel } from './familyModel';
import { sameKey } from '../articles/words';
import { pairsIn } from '../orders/pairs';

/** The setting `Produktbeschreibung=description, Farbe=color`: the attribute each of MÖVE's names goes to, by `sameKey` of both. */
export function namedAttributesOf(setting: string, family: FamilyModel): Map<string, string> {
  const pairs = pairsIn(setting);
  const wrong = [...pairs].filter(([, key]) => !family.attributes.has(sameKey(key))).map(([name, key]) => `${name}=${key}`);
  if (wrong.length > 0) {
    throw new Error(`The setting Attributes does not fit: the family ${family.key} has no attribute for ${wrong.join(', ')}.`);
  }
  return new Map([...pairs].map(([name, key]) => [sameKey(name), sameKey(key)]));
}
