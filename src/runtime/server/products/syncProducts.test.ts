import { describe, expect, it } from 'vitest';
import { namedAttributesOf } from './attributeSetting';
import { readFamily } from './familyModel';
import { filesOf } from './importFile';
import { type MapProduct, syncProducts } from './syncProducts';
import { article, articleService, productrWith, readableLog, text, unlisted } from '../../../../test/articleWorld';

const CHAIRS = `<hierarchy id="10">${text('text', 'Wohnen')}<child id="11">${text('text', 'Sessel')}</child></hierarchy>`;
const BASE = [
  CHAIRS,
  text('categoryText', 'Produktbeschreibung', { id: '3' }),
  text('categoryText', 'Pflege', { id: '4' }),
  `<propertyTexts id="F1"><propertyLanguages><propertyText lang="de" id="F1"><localizedText>Farbe</localizedText></propertyText><propertyText lang="en" id="F1"><localizedText>Color</localizedText></propertyText>${text('propertyValueText', 'Blau', { id: 'B' })}${text('propertyValueText', 'Blue', { id: 'B', lang: 'en' })}</propertyLanguages></propertyTexts>`,
  '<season id="S">Sommer</season>',
].join('');
const property = (id: string, inside: string, value = '') =>
  `<productProperty id="${id}"><productPropertyPartValues><productPropertyValue${value && ` id="${value}"`}>${inside}</productPropertyValue></productPropertyPartValues></productProperty>`;
const element = (value: string, id = '') =>
  `<productPropertyValueElement type="String"${id && ` id="${id}"`}>${value}</productPropertyValueElement>`;

interface Options {
  base?: string;
  attributes?: string;
  mapProduct?: MapProduct;
  isEverything?: boolean;
  budgetMs?: number;
}
async function run(
  entries: string[],
  productr = productrWith(),
  { base = BASE, attributes = '', mapProduct, isEverything = false, budgetMs }: Options = {}
) {
  const { log, says, lines } = readableLog();
  const family = await readFamily(productr.client, 'default');
  const done = await syncProducts({ articles: articleService({ base, entries }).service, productr: productr.client }, log, {
    family,
    named: namedAttributesOf(attributes, family),
    since: new Date(0),
    isEverything,
    mapProduct,
    pollMs: 0,
    budgetMs,
  }).catch((error: unknown) => error as Error);
  return { done, says, lines, productr, row: (sku: string) => productr.imports.flat().findLast((one) => one.external_id === sku) };
}

describe('an article new to Productr', () => {
  it('is made in the family of the settings, linked, with the values its attributes have a key for', async () => {
    const inside = [
      '<brand>Acme</brand><ean>4006381333931</ean><freeShipping>true</freeShipping><countOfPackages>2</countOfPackages><season>S</season>',
      '<hierarchy>11</hierarchy><hierarchy>99</hierarchy>',
      property('F1', element('B', 'B')),
    ].join('');
    const { done, row } = await run([article(1234, inside, { name: 'Sessel &amp; Hocker, "groß"' })]);
    expect(row('0001234-01')).toEqual({
      external_id: '0001234-01',
      sku: '0001234-01',
      gtin: '4006381333931',
      product_code: 'ametras-0001234-01',
      family: 'default',
      enabled: 'true',
      categories: 'ametras-c-11',
      'name.de': 'Sessel & Hocker, "groß"',
      brand: 'Acme',
      freeShipping: 'true',
      countOfPackages: '2',
      season: 'Sommer',
      'color.de': 'Blau',
      'color.en': 'Blue',
    });
    expect(done).toMatchObject({ articles: 1, created: 1, unknownCategories: 1, refused: 0 });
  });

  it('gets back the zeros MÖVE takes off an EAN, and goes without a wrong one', async () => {
    const { row, done, says } = await run([
      article(1, '<ean>12345670</ean>'),
      article(2, '<ean>614141000036</ean>'),
      article(3, '<ean>4006381333932</ean>'),
    ]);
    expect([1, 2, 3].map((number) => row(`000000${number}-01`)?.gtin)).toEqual(['12345670', '614141000036', undefined]);
    expect(done).toMatchObject({ created: 3, valuesLeftOut: 1 });
    expect(says('do not fit')).toMatchObject({ article: '0000003-01', attributes: 'ean' });
    expect((await run([article(4, '<ean>36000291452</ean>')])).row('0000004-01')?.gtin).toBe('0036000291452');
  });

  it('is not made while it is deleted, only shown or sold after advice', async () => {
    const productr = productrWith();
    await run(
      [
        article(1, '', { active: 'L' }),
        article(2, '<onlineSalesFlag>NO</onlineSalesFlag>'),
        article(3, '<onlineSalesFlag>CONSULTATION</onlineSalesFlag>'),
      ],
      productr
    );
    expect(productr.imports).toEqual([]);
    await run([article(4, '<onlineSalesFlag>YES</onlineSalesFlag>')], productr);
    expect([...productr.store.keys()]).toEqual(['0000004-01']);
  });
});

describe('what the retailer calls by names of its own', () => {
  const inside = [
    `<articleText categoryId="3">${text('htmlText', '&lt;p&gt;Weich&lt;/p&gt;')}</articleText>`,
    `<articleText categoryId="4">${text('htmlText', 'Nur trocken')}</articleText>`,
    `<dimension>${text('description', 'Aufstellmaß')}<width>80.5</width><height>0</height></dimension>`,
    property('M', element('Holz')),
  ].join('');

  it('goes where the settings say, and is listed where no attribute is for it', async () => {
    const { row, says } = await run([article(1, inside)], undefined, {
      attributes: 'Produktbeschreibung=description, Aufstellmass width=width',
    });
    expect(row('0000001-01')).toMatchObject({ 'description.de': '<p>Weich</p>', width: '80.5' });
    expect(says('No attribute of the family')).toEqual({ count: 2, names: 'Pflege, M' });
  });

  it('is a code as MÖVE writes it where the base data do not say what it means, and nothing where it is empty', async () => {
    const { row, says } = await run([article(1, `<season>W</season>${property('M', element(''))}`)]);
    expect(row('0000001-01')?.season).toBe('W');
    expect(says('No attribute of the family')).toBeUndefined();
  });

  it('goes before what only has the key of the attribute', async () => {
    const { row } = await run([article(1, `<brand>Acme</brand>${property('M', element('Holz'))}`)], undefined, { attributes: 'M=brand' });
    expect(row('0000001-01')?.brand).toBe('Holz');
  });

  it('is a mistake of the settings where the attribute is none', async () => {
    const family = await readFamily(productrWith().client, 'default');
    expect(() => namedAttributesOf('Pflege=care, Farbe=color', family)).toThrow('no attribute for Pflege=care.');
  });

  it('is the defined value where its id names one, else its elements together', async () => {
    const { row } = await run([
      article(1, property('F1', element('x'), 'B')),
      article(2, property('F1', element('Hell') + element('grau'))),
    ]);
    expect(row('0000001-01')).toMatchObject({ 'color.de': 'Blau', 'color.en': 'Blue' });
    expect(row('0000002-01')).toMatchObject({ 'color.de': 'Hell grau', 'color.en': 'Hell grau' });
  });
});

describe('the languages of MÖVE', () => {
  const named = (lang: string, name: string) => text('articleName', name, { lang });
  const bare = (inside: string) =>
    `<article><articleId><articleNumber>1</articleNumber><articleVersion>1</articleVersion></articleId>${inside}</article>`;

  it('are those of the project also where a region is named', async () => {
    const base = `<hierarchy id="10">${text('text', 'Wohnen', { lang: 'de_DE' })}</hierarchy>`;
    const { row, productr } = await run([bare(named('de-DE', 'Sessel') + named('en_GB', 'Chair'))], undefined, { base });
    expect(row('0000001-01')).toMatchObject({ 'name.de': 'Sessel', 'name.en': 'Chair' });
    expect(productr.categories.at(-1)?.label).toEqual({ de: 'Wohnen' });
  });

  it('leave a translation of a category alone, and rename what MÖVE itself has', async () => {
    const tree = (name: string, lang = 'de-DE') => ({ base: `<hierarchy id="10">${text('text', name, { lang })}</hierarchy>` });
    const label = async (lang: string) => {
      const productr = productrWith();
      await run([], productr, tree('Wohnen', lang));
      Object.assign(productr.categories.at(-1)!.label, { en: 'Living' });
      await run([], productr, tree('Leben', lang));
      return productr.categories.at(-1)?.label;
    };
    expect(await label('de-DE')).toEqual({ de: 'Leben', en: 'Living' });
    expect(await label('')).toEqual({ de: 'Leben', en: 'Living' });
  });

  it('are named where the project has none of them', async () => {
    const { says, done } = await run([bare(named('fr', 'Fauteuil'))]);
    expect(says('do not fit')).toEqual({ article: '0000001-01', attributes: 'name' });
    expect(done).toMatchObject({ valuesLeftOut: 1 });
  });
});

describe('an article Productr holds', () => {
  it('goes by its link, so its SKU, family and code stay as they are there', async () => {
    const { row } = await run([article(1, '<ean>4006381333931</ean>')], productrWith({ variants: [{ sku: '0000001-01' }] }));
    expect(row('0000001-01')).toEqual({ external_id: '0000001-01', enabled: 'true', 'name.de': 'Sessel 1' });
  });

  it('is taken over by its SKU where a person made it, and linked by that', async () => {
    const productr = productrWith({ variants: [{ sku: '0000001-01', isLinked: false }] });
    const { row, done } = await run([article(1)], productr);
    expect(row('0000001-01')).toEqual({ external_id: '0000001-01', sku: '0000001-01', enabled: 'true', 'name.de': 'Sessel 1' });
    expect(done).toMatchObject({ created: 0, changed: 1 });
  });

  it('is switched off once the shop no longer sells it, and on again when it does', async () => {
    const productr = productrWith({ variants: ['0000001-01', '0000002-01', '0000003-01'].map((sku) => ({ sku })) });
    const { done } = await run([unlisted(1), article(2, '', { active: 'L' }), unlisted(9)], productr);
    expect([...productr.store.values()].map(({ enabled }) => enabled)).toEqual(['false', 'false', 'true']);
    expect(done).toMatchObject({ switchedOff: 2 });
    await run([article(1)], productr);
    expect(productr.store.get('0000001-01')?.enabled).toBe('true');
  });

  it('fails the run where Productr does not switch it off', async () => {
    const refuses = (row: Record<string, string>) => (row.enabled === 'false' ? { problem: 'error2', column: null } : undefined);
    const productr = productrWith({ variants: [{ sku: '0000001-01' }], refuses });
    const { done } = await run([unlisted(1), article(2)], productr);
    expect((done as Error).message).toContain('no longer sells: 1');
    expect(productr.store.has('0000002-01')).toBe(true);
  });

  it('stays on sale where MÖVE names it taken out and listed on one page', async () => {
    const productr = productrWith({ variants: [{ sku: '0000001-01' }] });
    await run([article(1), unlisted(1)], productr);
    expect(productr.store.get('0000001-01')?.enabled).toBe('true');
  });

  it('keeps the values the family a person moved it to has', async () => {
    const productr = productrWith({ variants: [{ sku: '0000001-01', family: 'f2', code: 'ametras-0000001-01' }] });
    const { done } = await run([article(1, '<brand>Acme</brand><season>S</season>')], productr);
    expect(productr.store.get('0000001-01')?.cells).toEqual({ 'name.de': 'Sessel 1' });
    expect(productr.imports).toHaveLength(2);
    expect(done).toMatchObject({ changed: 1, refused: 0 });
  });
});

describe('what Productr refuses', () => {
  it('costs one value and not the article', async () => {
    const productr = productrWith({ refuses: (row) => (row.brand === 'Acme' ? { problem: 'value', column: 'brand' } : undefined) });
    const { done } = await run([article(1, '<brand>Acme</brand>'), article(2, '<brand>Other</brand>')], productr);
    expect(productr.store.get('0000001-01')?.cells).toEqual({ 'name.de': 'Sessel 1' });
    expect(productr.store.get('0000002-01')?.cells.brand).toBe('Other');
    expect(done).toMatchObject({ created: 2, valuesLeftOut: 1 });
  });

  it('is named where nothing can be left out, and the others are taken', async () => {
    const productr = productrWith({ refuses: (row) => (row.sku === '0000001-01' ? { problem: 'taken', column: 'sku' } : undefined) });
    const { done, says } = await run([article(1), article(2)], productr);
    expect(done).toMatchObject({ created: 1, refused: 1 });
    expect(says('refused an article')).toEqual({ article: '0000001-01', problem: 'taken', column: 'sku' });
  });
});

describe('the categories', () => {
  const tree = (...inside: string[]) => ({ base: inside.join('') });
  const node = (id: string, name: string, ...children: string[]) =>
    `<hierarchy id="${id}">${text('text', name)}${children.join('').replaceAll('hierarchy', 'child')}</hierarchy>`;
  const parentsIn = ({ categories }: ReturnType<typeof productrWith>) =>
    Object.fromEntries(categories.map(({ key, parentId }) => [key, parentId?.replace('id-', '') ?? null]));

  it('are one tree, written once and only where they differ', async () => {
    const productr = productrWith();
    await run([], productr);
    expect(parentsIn(productr)).toEqual({ ametras: null, 'ametras-c-10': 'ametras', 'ametras-c-11': 'ametras-c-10' });
    const before = productr.writes.length;
    await run([], productr);
    expect(productr.writes).toHaveLength(before);
    await run([], productr, tree(node('10', 'Leben', node('11', 'Sessel'))));
    expect(productr.writes.slice(before)).toEqual(['update ametras-c-10']);
  });

  it('move with MÖVE, also where parent and child change places', async () => {
    const productr = productrWith();
    await run([], productr);
    await run([], productr, tree(node('11', 'Sessel', node('10', 'Wohnen'))));
    expect(parentsIn(productr)).toMatchObject({ 'ametras-c-11': 'ametras', 'ametras-c-10': 'ametras-c-11' });
  });

  it('share a name, and stay in Productr when MÖVE no longer has them', async () => {
    const productr = productrWith();
    await run([], productr, tree(node('1', 'Garten', node('2', 'Stühle')), node('3', 'Küche', node('4', 'Stühle'))));
    expect(productr.categories).toHaveLength(5);
    expect(productr.categories.find(({ key }) => key === 'ametras-c-4')?.slugs).toEqual({ de: 'stuehle-4' });
    const { says } = await run([], productr, tree(node('1', 'Garten', node('2', 'Stühle'))));
    expect(productr.categories).toHaveLength(5);
    expect(says('no longer has')).toEqual({ count: 2 });
  });

  it('cost only themselves where Productr refuses one', async () => {
    const productr = productrWith({ maxDepth: 2 });
    const { done, says } = await run([article(1, '<hierarchy>11</hierarchy><hierarchy>10</hierarchy>')], productr);
    expect(says('refused a category')).toEqual({ category: '11', reason: 'parentId: tooDeep' });
    expect(productr.store.get('0000001-01')?.cells.categories).toBe('ametras-c-10');
    expect(done).toMatchObject({ created: 1 });
  });

  it('do not hold up the articles, though the run fails for them', async () => {
    const productr = productrWith({ isCut: true });
    await run([], productr);
    const { done } = await run([article(1, '<hierarchy>11</hierarchy>')], productr);
    expect(productr.store.has('0000001-01')).toBe(true);
    expect((done as Error).message).toContain('The categories were not taken over');
  });
});

describe('a run', () => {
  it('fails where MÖVE lists nothing at all though asked for everything', async () => {
    expect((await run([], undefined, { isEverything: true })).done).toMatchObject({
      message: expect.stringContaining('Check the setting Store'),
    });
    expect((await run([])).done).toMatchObject({ articles: 0 });
  });

  it('says so where it does not get through', async () => {
    const { done, productr } = await run([article(1)], undefined, { budgetMs: 0 });
    expect((done as Error).message).toContain('more articles than a run gets through');
    expect(productr.imports).toEqual([]);
  });

  it('has a project map an article, and leaves out one whose mapping fails', async () => {
    const mapProduct: MapProduct = ({ row }) => {
      if (row.sku === '0000001-01') throw new Error('kaputt');
      row.brand = 'Ours';
    };
    const { done, productr, says } = await run([article(1), article(2)], undefined, { mapProduct });
    expect([...productr.store.values()].map(({ sku, cells }) => [sku, cells.brand])).toEqual([['0000002-01', 'Ours']]);
    expect(done).toMatchObject({ refused: 1 });
    expect(says('own mapping failed')).toEqual({ article: '0000001-01', reason: 'kaputt' });
  });

  it('names an article whose number cannot be read', async () => {
    const { done } = await run([article(12_345_678), article(2)]);
    expect(done).toMatchObject({ unreadable: 1, created: 1 });
  });

  it('says which family is missing', async () => {
    await expect(readFamily(productrWith().client, 'chairs')).rejects.toThrow('no family with the key chairs');
  });
});

it('splits a file before it grows past what Productr takes', () => {
  const large = (id: string) => ({ externalId: id, rows: [{ external_id: id, description: 'x'.repeat(3_000_000) }] });
  expect(filesOf([large('1'), large('2')])).toHaveLength(2);
});
