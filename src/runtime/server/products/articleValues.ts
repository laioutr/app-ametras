import type { BaseData } from '../articles/baseData';
import type { FamilyModel } from './familyModel';
import { idOf, languageOf, sameKey, type Texts, textsOf } from '../articles/words';
import { listOf, type Node, nodeOf, nodesOf, textOf } from '../moeve/envelope';

/** What MÖVE says of one attribute: its values by language, `''` for those without one. */
export type Said = Map<string, string[]>;

/** What an article says by itself, by the name of the field. */
const PLAIN = [
  'modelName',
  'normalDeliveryTime',
  'normalPostDeliveryTime',
  'brand',
  'label',
  'minimumOrderValue',
  'countOfPackages',
  'internalPackagingUnit',
  'externalPackagingUnit',
  'quantityCalculationFactor',
  'supplierNumber',
  'supplierArticleNumber',
  'takeOffAvailable',
  'onlineOnly',
  'directDeliveryCode',
  'salesHint',
  'finalStockFlag',
  'shopControl1',
  'shopControl2',
  'clickReserve',
  'freeShipping',
  'freeAssembly',
  'configurable',
  'organisationModel',
  'statisticModel',
];
/** Codes whose meaning is in the base data, in a list of the same name. */
const CODES = [
  'quantityUnit',
  'installationState',
  'orderBlock',
  'basicQuantityUnit',
  'deliveryType',
  'purchasingArea',
  'abcCode',
  'priceLabelType',
  'expiryCode',
  'season',
  'salesTax',
  'priceLabelText',
  'promotionalPriceText',
];
const MEASURES = ['length', 'width', 'height', 'volume', 'weight', 'diameter'];

export interface ArticleValues {
  /** By the attribute's `sameKey`. */
  values: Map<string, Said>;
  /** Texts, properties and measures no attribute of the family is for, as the retailer calls them. */
  unplaced: string[];
}

/**
 * Everything an article says, at the attributes it is for: the one the settings name for it, else the one of the same key.
 * What the settings name goes before what only has the same key.
 */
export function articleValuesOf(
  article: Node,
  { base, family, named }: { base: BaseData; family: FamilyModel; named: ReadonlyMap<string, string> }
): ArticleValues {
  const byKey: ArticleValues['values'] = new Map();
  const bySetting: ArticleValues['values'] = new Map();
  const unplaced: string[] = [];

  function say(names: string[], texts: Texts) {
    const said = Object.entries(texts).filter(([, text]) => text.trim() !== '');
    if (said.length === 0) return true;
    const setting = names.map((name) => named.get(sameKey(name))).find(Boolean);
    const key = setting ?? names.map(sameKey).find((name) => family.attributes.has(name));
    if (key === undefined) return false;
    const values = setting ? bySetting : byKey;
    const held = values.get(key) ?? new Map<string, string[]>();
    for (const [language, text] of said) held.set(language, [...(held.get(language) ?? []), text.trim()]);
    values.set(key, held);
    return true;
  }
  /** The same for what the retailer named: the names are in several languages, or there is only an id. */
  function sayNamed(names: Texts | undefined, id: string, texts: Texts, addition = '') {
    const all = Object.values(names ?? {}).map((name) => name + addition);
    if (!say(all.length > 0 ? all : [id + addition], texts)) unplaced.push(all[0] ?? id + addition);
  }

  say(['articleName', 'name'], textsOf(article.articleName));
  say(['articleName2'], textsOf(article.articleName2));
  say(['articleName3'], textsOf(article.articleName3));
  for (const field of PLAIN) say([field], { '': textOf(article[field]) });
  for (const field of CODES) {
    const code = textOf(article[field]).trim();
    if (code) say([field], base.meaningOf(field, code));
  }
  say(['articleType'], { '': textOf(nodeOf(article.articleType)?.value) });

  for (const text of listOf(article.articleText)) {
    const category = String(nodeOf(text)?.['@_categoryId'] ?? '').trim();
    sayNamed(base.textCategories.get(category), category, textsOf(nodeOf(text)?.htmlText));
  }
  for (const dimension of nodesOf(article.dimension)) {
    for (const measure of MEASURES) {
      const number = textOf(dimension[measure]).trim();
      // MÖVE writes a 0 where nobody measured.
      if (number && Number(number) !== 0)
        sayNamed(textsOf(dimension.description), idOf(dimension.description), { '': number }, ` ${measure}`);
    }
  }
  for (const property of listOf(article.productProperty)) {
    const known = base.properties.get(idOf(property));
    const parts = listOf(nodeOf(property)?.productPropertyPartValues);
    for (const value of parts.flatMap((part) => listOf(nodeOf(part)?.productPropertyValue))) {
      sayNamed(known?.name, idOf(property), valueOf(value, known?.values));
    }
  }
  return { values: new Map([...byKey, ...bySetting]), unplaced };
}

/** A property's value: the defined one its id names, else its elements one after the other. */
function valueOf(value: unknown, defined: ReadonlyMap<string, Texts> = new Map()): Texts {
  const whole = defined.get(idOf(value));
  if (whole) return whole;
  const elements = listOf(nodeOf(value)?.productPropertyValueElement).map((element) => ({
    own: textOf(element).trim(),
    texts: defined.get(idOf(element)),
    language: languageOf(nodeOf(element)),
  }));
  const languages = new Set(elements.flatMap(({ texts, language }) => (texts ? Object.keys(texts) : [language])));
  return Object.fromEntries(
    [...languages].map((language) => [
      language,
      elements
        .map(({ own, texts }) => texts?.[language] ?? own)
        .filter(Boolean)
        .join(' '),
    ])
  );
}
