import { describe, expect, it } from 'vitest';
import { articleAccessOf } from './articleSettings';
import { changesSince } from './changesSince';
import { ownLanguageOf } from './words';
import { article, articleService, fault, unlisted } from '../../../../test/articleWorld';
import { nodeOf, textOf } from '../moeve/envelope';
import { AMETRAS_APP, settingsOf } from '../settings';

type World = Parameters<typeof articleService>[0];
async function read(world: World) {
  const { asked, service } = articleService(world);
  const numbers: string[] = [];
  for await (const { articles, unlisted: gone } of service.articles(new Date('2026-12-31T10:00:00.123Z'))) {
    numbers.push(
      ...articles.map(({ articleId }) => textOf(nodeOf(articleId)?.articleNumber)),
      ...gone.map((one) => `-${textOf(one.articleNumber)}`)
    );
  }
  return { numbers, asked };
}
const five = [1, 2, 3, 4, 5].map((number) => article(number));

describe('the pages of MÖVE', () => {
  it('are all read, whether they count from 0 or 1 and whatever stands outside of them', async () => {
    for (const first of [0, 1] as const) {
      for (const outside of ['fault', 'empty', 'nearest'] as const) {
        const { numbers } = await read({ entries: five, first, outside });
        expect(numbers, `${first} ${outside}`).toEqual(['1', '2', '3', '4', '5']);
      }
    }
  });

  it('go on behind one MÖVE left entries out of', async () => {
    const { numbers } = await read({ entries: five, thinned: [1] });
    expect(numbers).toEqual(['1', '2', '4', '5']);
  });

  it('fail where one breaks off in the middle', async () => {
    await expect(read({ entries: five, broken: [1] })).rejects.toThrow('could not carry out getArticles');
    await expect(read({ entries: five, broken: [0, 1] })).rejects.toThrow('could not carry out getArticles');
  });

  it('are none missing where MÖVE refuses one it has', async () => {
    for (const first of [0, 1] as const) {
      for (const page of [0, 1, 2]) {
        const world = { entries: five, first, outside: 'fault' } as const;
        expect((await read({ ...world, flaky: [page + first] })).numbers, `${first} ${page}`).toHaveLength(5);
        await expect(read({ ...world, broken: [page + first] }), `${first} ${page}`).rejects.toThrow('could not carry out');
      }
    }
  });

  it('end behind a full one, and not at one MÖVE left everything out of', async () => {
    for (const first of [0, 1] as const)
      expect((await read({ entries: five.slice(0, 4), first, outside: 'fault' })).numbers).toHaveLength(4);
    expect((await read({ entries: five, emptied: [1] })).numbers).toEqual(['1', '2', '5']);
  });

  const kinds = ['fault', 'empty', 'nearest'] as const;
  /** A service that counts from 0 is never asked for a page before its first. */
  const services = kinds.flatMap((outside) => [
    { first: 0, outside } as const,
    ...kinds.map((before) => ({ first: 1, before, outside }) as const),
  ]);
  it.each(services)('never end early without a word, whatever MÖVE refuses: %o', async (kind) => {
    for (const length of [20, 22, 40, 45, 60]) {
      const world = { entries: Array.from({ length }, (_, number) => article(number + 1)), pageSize: 20, ...kind };
      expect((await read(world)).numbers).toHaveLength(length);
      for (let place = 0; place < length; place += 1)
        await expect(read({ ...world, spoiled: [place] }), `${length} at ${place}`).rejects.toThrow('could not carry out');
      const pages = Math.ceil(length / 20);
      for (let page = kind.first; page < pages + kind.first; page += 1)
        expect((await read({ ...world, flaky: [page] })).numbers, `${length} page ${page}`).toHaveLength(length);
      for (let dies = 0; dies < pages; dies += 1) await expect(read({ ...world, dies })).rejects.toThrow('could not carry out');
    }
  });

  it('fail for the only article of the last one too, where MÖVE refuses no page behind the end', async () => {
    const entries = Array.from({ length: 21 }, (_, number) => article(number + 1));
    for (const first of [0, 1] as const)
      await expect(read({ entries, pageSize: 20, first, outside: 'empty', spoiled: [20] })).rejects.toThrow('could not carry out');
  });

  it.each(services)('are read or fail where MÖVE hands out no small ones: %o', async (kind) => {
    const world = { entries: Array.from({ length: 45 }, (_, number) => article(number + 1)), pageSize: 20, smallest: 5, ...kind };
    if (kind.outside === 'fault') await expect(read(world)).rejects.toThrow('could not carry out');
    else expect((await read(world)).numbers).toHaveLength(45);
    for (const place of [0, 25, 44]) await expect(read({ ...world, spoiled: [place] })).rejects.toThrow('could not carry out');
    if (kind.first === 0) await expect(read({ ...world, entries: five, spoiled: [2] })).rejects.toThrow('could not carry out');
  });

  it('are none where nothing changed, also where MÖVE refuses a page 0', async () => {
    for (const kind of services) expect((await read(kind)).numbers).toEqual([]);
  });

  it('hold what is no longer listed too', async () => {
    expect((await read({ entries: [article(1), unlisted(2)] })).numbers).toEqual(['1', '-2']);
  });
});

it('asks as the schema has it, element by element', async () => {
  const { asked } = await read({ entries: [article(1)] });
  expect(asked[0]!.body).toContain(
    '<v4:getArticlesRequest><v4:companyId>1</v4:companyId><v4:storeId>501</v4:storeId><v4:changesSince>2026-12-31T10:00:00Z</v4:changesSince><v4:paging><v4:pageNumber>0</v4:pageNumber><v4:pageSize>2</v4:pageSize></v4:paging></v4:getArticlesRequest>'
  );
});

it('does not take another web service for an empty shop', async () => {
  const fetcher = (async () => new Response('<E:Envelope xmlns:E="x"><E:Body><other/></E:Body></E:Envelope>')) as typeof fetch;
  const { createArticleService } = await import('./articleService');
  const service = createArticleService({ url: 'https://x.test', companyId: 1, storeId: 1 }, { fetcher });
  await expect(service.articles(new Date()).next()).rejects.toThrow("is not MÖVE's article service");
});

it('does not take a MÖVE that refuses everything for an empty shop', async () => {
  const { createArticleService } = await import('./articleService');
  const fetcher = (async () => fault()) as typeof fetch;
  const service = createArticleService({ url: 'https://x.test', companyId: 1, storeId: 1 }, { fetcher });
  await expect(service.prices(new Date()).next()).rejects.toThrow('could not carry out getPrices');
});

describe('from when on changes are read', () => {
  const hours = [0, 5];
  it('is everything in the hours given, by the clock of MÖVE', () => {
    expect(changesSince(new Date('2026-12-30T23:05:00Z'), hours).isEverything).toBe(true);
    expect(changesSince(new Date('2026-07-30T22:05:00Z'), hours).isEverything).toBe(true);
    expect(changesSince(new Date('2026-12-31T00:05:00Z'), hours).isEverything).toBe(false);
  });
  it('is further back than the run before, and what a person asks for', () => {
    const now = new Date('2026-12-31T10:05:00Z');
    expect(now.getTime() - changesSince(now, hours).since.getTime()).toBeGreaterThan(2 * 3_600_000);
    expect(changesSince(now, hours, true).since.getTime()).toBe(0);
  });
});

describe('the access', () => {
  const settings = (more: object) =>
    settingsOf({
      [AMETRAS_APP]: {
        moeveUrl: 'https://m.example.test',
        moeveCompanyId: '1',
        moeveUserName: 'shop',
        productrToken: 'x',
        moeveStore: '501',
        ...more,
      },
    });
  it('is none while no address is given, and names what does not fit', () => {
    expect(articleAccessOf(settings({}))).toBeUndefined();
    expect(() => articleAccessOf(settings({ moeveArticlesUrl: 'http://10.0.0.1:2497/ws/v4/shop' }))).toThrow('https://');
    expect(() => articleAccessOf(settings({ moeveArticlesUrl: 'https://a.example.test', moeveStore: '' }))).toThrow('setting Store');
  });
  it('takes no header that every request sets itself', () => {
    const named = { moeveArticlesUrl: 'https://a.example.test', moeveHeaderName: 'SOAPAction', moeveHeaderValue: 'k' };
    expect(() => articleAccessOf(settings(named))).toThrow('Gateway header');
  });
  it('carries the header of the gateway', () => {
    const access = articleAccessOf(
      settings({ moeveArticlesUrl: 'https://a.example.test', moeveHeaderName: 'x-api-key', moeveHeaderValue: 'k' })
    );
    expect(access).toMatchObject({ companyId: 1, storeId: 501, headers: { 'x-api-key': 'k' } });
  });
});

it("takes MÖVE's language for the nearest the project has", () => {
  expect(ownLanguageOf('de-DE', ['de-AT', 'de'])).toBe('de');
  expect(ownLanguageOf('de', ['en', 'de-AT'])).toBe('de-AT');
  expect(ownLanguageOf('fr', ['en', 'de'])).toBeUndefined();
});
