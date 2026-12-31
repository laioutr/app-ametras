import { idOf, type Texts, textsOf } from './words';
import { listOf, type Node, nodeOf, textOf } from '../moeve/envelope';

/** A category of MÖVE's trees. */
export interface Hierarchy {
  id: string;
  label: Texts;
  children: Hierarchy[];
}

export interface Property {
  name: Texts;
  /** The texts of its defined values, by their ids. */
  values: ReadonlyMap<string, Texts>;
}

/** What articles name by an id only. */
export interface BaseData {
  hierarchies: Hierarchy[];
  /** The names of the kinds of text an article has. */
  textCategories: ReadonlyMap<string, Texts>;
  properties: ReadonlyMap<string, Property>;
  /** The meaning of one of MÖVE's codes, such as of `season`; the code itself where MÖVE does not tell. */
  meaningOf(list: string, code: string): Texts;
}

/** Elements of one id, one for each language, together. */
function byId(elements: unknown, read?: (element: unknown) => string): Map<string, Texts> {
  const texts = new Map<string, Texts>();
  for (const element of listOf(elements)) texts.set(idOf(element), { ...texts.get(idOf(element)), ...textsOf(element, read) });
  texts.delete('');
  return texts;
}

const hierarchyOf = (node: unknown): Hierarchy => {
  const { text, child } = nodeOf(node) ?? {};
  return { id: idOf(node), label: textsOf(text), children: listOf(child).map(hierarchyOf) };
};

function propertyOf(node: unknown): Property {
  const languages = nodeOf(nodeOf(node)?.propertyLanguages) ?? {};
  const named = textsOf(languages.propertyText, (element) => textOf(nodeOf(element)?.localizedText));
  const own = byId(languages.propertyAttributeText).get(idOf(node)) ?? {};
  return { name: Object.keys(named).length > 0 ? named : own, values: byId(languages.propertyValueText) };
}

export function baseDataOf(answer: Node): BaseData {
  const lists = new Map<string, Map<string, Texts>>();
  return {
    hierarchies: listOf(answer.hierarchy).map(hierarchyOf),
    textCategories: byId(answer.categoryText),
    properties: new Map(listOf(answer.propertyTexts).map((node) => [idOf(node), propertyOf(node)])),
    meaningOf(list, code) {
      const known = lists.get(list) ?? byId(answer[list]);
      lists.set(list, known);
      const texts = known.get(code);
      return texts && Object.keys(texts).length > 0 ? texts : { '': code };
    },
  };
}
