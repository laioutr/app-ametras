import { listOf, type Node, nodeOf, textOf } from '../moeve/envelope';

const LANGUAGE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

/** A text by language; `''` for one MÖVE gives none. */
export type Texts = Record<string, string>;

export const idOf = (node: unknown) => String(nodeOf(node)?.['@_id'] ?? '').trim();

/** MÖVE's `de_DE` as Productr writes it; empty for none. */
export function languageOf(node: Node | undefined): string {
  const written = String(node?.['@_lang'] ?? '')
    .trim()
    .replace(/_/g, '-')
    .replace(/^[A-Za-z]+/, (letters) => letters.toLowerCase());
  return LANGUAGE.test(written) ? written : '';
}

/** What several elements say, each in its language. */
export function textsOf(elements: unknown, read: (element: unknown) => string = textOf): Texts {
  return Object.fromEntries(
    listOf(elements)
      .map((element) => [languageOf(nodeOf(element)), read(element).trim()] as const)
      .filter(([, text]) => text !== '')
  );
}

/** What is said in a language: also in another region's form of it, as `de-DE` for `de`, else what has no language. */
export function saidIn<T>(said: ReadonlyMap<string, T>, language: string): T | undefined {
  const base = (tag: string) => tag.split('-')[0]!;
  const related = [...said.keys()].find((tag) => base(tag) === base(language));
  return said.get(language) ?? said.get(base(language)) ?? said.get(related ?? '');
}

/** The language of the project MÖVE's own is; what has none is in the first of the project. */
export function ownLanguageOf(written: string, languages: readonly string[]): string | undefined {
  const [base] = written.split('-');
  if (written === '') return languages[0];
  return [written, base].find((tag) => languages.includes(tag!)) ?? languages.find((language) => language.split('-')[0] === base);
}

export const slugged = (text: string) =>
  text
    .toLowerCase()
    .replace(/[äöüß]/g, (letter) => ({ ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' })[letter]!)
    .normalize('NFD')
    .replace(/[\u0300-\u036F]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** What two spellings of one key share: `short_description` and `shortDescription`, `Größe` and `groesse`. */
export const sameKey = (key: string) => slugged(key).replace(/-/g, '');
