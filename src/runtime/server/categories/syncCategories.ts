import { categoryKeyOf, ROOT_KEY } from './categoryKey';
import type { Hierarchy } from '../articles/baseData';
import type { Category, ProductrClient } from '../productr/client';
import type { TaskLogger } from '@laioutr-core/core-types/tasks';
import { ownLanguageOf, saidIn, slugged, type Texts } from '../articles/words';
import { nameSome } from '../nameSome';
import { TREE_BYTES } from '../productr/client';
import { ProductrError } from '../productr/productrError';
import { ProductrRefusal } from '../productr/productrRefusal';

/** What Productr takes at most, per language. */
const NAME_CHARS = 200;
/** What a category takes in Productr's answer beside its texts: ids, counts and the names of the fields. */
const ROW_BYTES = 420;
const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

interface Wanted {
  id: string;
  key: string;
  parentKey: string;
  label: Texts;
  /** The languages of the label MÖVE itself has; the others are filled with one of these. */
  own: ReadonlySet<string>;
}

/** Every category, a parent before its children. */
function* inOrder(hierarchies: readonly Hierarchy[], parentKey: string, languages: readonly string[]): Generator<Wanted> {
  for (const { id, label, children } of hierarchies) {
    const key = categoryKeyOf(id);
    const said = new Map(Object.entries(label));
    const fitting = languages.flatMap((language) => [[language, saidIn(said, language)] as const]).filter(([, name]) => name !== undefined);
    // A name in a language the project does not have is better than none.
    const names = (fitting.length > 0 ? fitting : [...said].filter(([language]) => language !== '')) as [string, string][];
    const own = new Set(fitting.length > 0 ? [...said.keys()].map((written) => ownLanguageOf(written, languages) ?? '') : said.keys());
    yield {
      id,
      key,
      parentKey,
      own,
      label: Object.fromEntries(names.map(([language, name]) => [language, name.slice(0, NAME_CHARS).trim()])),
    };
    yield* inOrder(children, key, languages);
  }
}

/** The id keeps two categories of one name apart ("Chairs" under Garden and under Kitchen). */
const slugsOf = ({ id, label }: Wanted): Texts =>
  Object.fromEntries(Object.entries(label).map(([language, name]) => [language, `${slugged(name)}-${slugged(id)}`.replace(/^-|-$/g, '')]));

/**
 * Brings MÖVE's categories into one tree of Productr. MÖVE hands them all out at once, so only what differs is written. One
 * MÖVE no longer has is only reported: a connected system deletes nothing in Productr. Answers the keys Productr holds.
 */
export async function syncCategories(
  productr: ProductrClient,
  log: TaskLogger,
  hierarchies: readonly Hierarchy[],
  languages: readonly string[]
) {
  const done = { created: 0, renamed: 0, moved: 0, refused: 0, goneFromMoeve: 0 };
  const report = nameSome(log);
  const found = (await productr.categoryTrees()).find(({ key }) => key === ROOT_KEY);
  const root = found ?? (await productr.createCategory({ key: ROOT_KEY, label: { en: 'Ametras MÖVE', de: 'Ametras MÖVE' } }));
  const held = new Map((found ? await productr.categoriesOf(root.id) : []).map((category) => [category.key, category]));
  let bytes = [...held.values()].reduce((sum, category) => sum + bytesOf(category), 0);

  const wanted = new Map<string, Wanted>();
  for (const category of inOrder(hierarchies, ROOT_KEY, languages)) {
    if (category.id !== '' && !wanted.has(category.key)) wanted.set(category.key, category);
  }

  async function attempt<T>({ id }: Wanted, write: () => Promise<T>): Promise<T | undefined> {
    try {
      return await write();
    } catch (error) {
      if (!(error instanceof ProductrRefusal)) throw error;
      done.refused += 1;
      report('Productr refused a category', { category: id, reason: error.reason });
      return undefined;
    }
  }

  async function create(category: Wanted, parentId: string) {
    const { key, label } = category;
    const slugs = slugsOf(category);
    // Past what Productr hands out at once, no run could read the tree again.
    if (bytes + ROW_BYTES + bytesOf({ key, label, slugs }) > TREE_BYTES) {
      throw new ProductrError(`The categories have reached the size of a tree Productr hands out at once (${held.size} categories).`);
    }
    const made = await attempt(category, async () => {
      try {
        return await productr.createCategory({ key, label, parentId, slugs });
      } catch (error) {
        // Another category holds the address: this one takes its key's.
        if (error instanceof ProductrRefusal && /^slugs[^;]*: slugTaken$/.test(error.reason))
          return productr.createCategory({ key, label, parentId });
        throw error;
      }
    });
    if (!made) return;
    bytes += ROW_BYTES + bytesOf({ key, label, slugs });
    done.created += 1;
    held.set(key, { ...made, key, parentId, label, description: {} });
  }

  async function rename(category: Wanted, current: Category) {
    // A language MÖVE does not send, such as a translation, stays.
    const own = Object.entries(category.label).filter(([language]) => category.own.has(language));
    const label = { ...category.label, ...current.label, ...Object.fromEntries(own) };
    if (Object.entries(label).every(([language, name]) => current.label[language] === name)) return;
    const written = await attempt(category, () => productr.updateCategory(current.id, { label, revision: current.revision }));
    if (!written) return;
    Object.assign(current, { label, revision: written.revision });
    done.renamed += 1;
  }

  const parentIdOf = ({ parentKey }: Wanted) => (parentKey === ROOT_KEY ? root.id : held.get(parentKey)?.id);
  for (const category of wanted.values()) {
    const current = held.get(category.key);
    if (current) await rename(category, current);
    // Its parent was refused: no place for it yet.
    else if (parentIdOf(category)) await create(category, parentIdOf(category)!);
  }

  /** One move can make room for another, as where parent and child change places. */
  const refusals = new Map<string, string>();
  for (let hasMoved = true; hasMoved;) {
    hasMoved = false;
    for (const category of wanted.values()) {
      const current = held.get(category.key);
      const parentId = parentIdOf(category);
      if (!current || !parentId || current.parentId === parentId) continue;
      try {
        const { revision } = await productr.moveCategory(current.id, { parentId, revision: current.revision });
        Object.assign(current, { parentId, revision });
      } catch (error) {
        if (!(error instanceof ProductrRefusal)) throw error;
        refusals.set(category.id, error.reason);
        continue;
      }
      refusals.delete(category.id);
      done.moved += 1;
      hasMoved = true;
    }
  }
  for (const [category, reason] of refusals) report('Productr refused to move a category', { category, reason });
  done.refused += refusals.size;
  done.goneFromMoeve = [...held.keys()].filter((key) => !wanted.has(key)).length;
  if (done.goneFromMoeve > 0)
    log.warn('Categories MÖVE no longer has are still in Productr: remove them there', { count: done.goneFromMoeve });
  return { keys: new Set(held.keys()), done };
}
