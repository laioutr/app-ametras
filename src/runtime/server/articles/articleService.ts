import type { TaskLogger } from '@laioutr-core/core-types/tasks';
import { listOf, type Node, nodeOf, nodesOf } from '../moeve/envelope';
import { MoeveError } from '../moeve/moeveError';
import { MoeveFault } from '../moeve/moeveFault';
import { type SoapAccess, soapCaller, type SoapOptions } from '../moeve/soapCaller';

const NAMESPACE = 'http://www.ametras.com/moeve/shop/service/v4/';
/** MÖVE gathers a page from many tables, which may take it long. */
const TIMEOUT_MS = 120_000;
/** MÖVE names a bound for a page and not which; it hands out 500 where none is asked for. */
const PAGE_SIZE = 200;
/** Into how many smaller ones a refused page is split to see whether anything stands there. */
const PARTS = 10;
const FAR = 1000;
/** Far more than any catalogue has. */
const MAX_PAGES = 10_000;

export interface ArticleAccess extends SoapAccess {
  companyId: number;
  storeId: number;
}

export interface ArticlePage {
  articles: Node[];
  /** Articles taken out of the shop: their numbers alone. */
  unlisted: Node[];
}

/** The web service of MÖVE's Artikelmanager for shops. */
export interface ArticleService {
  /** What articles refer to by id: categories, properties, texts. */
  baseData(): Promise<Node>;
  /** The articles of the store changed since then, a page at a time. */
  articles(since: Date): AsyncGenerator<ArticlePage>;
  /** The same for prices: of each article its prices from today on. */
  prices(since: Date): AsyncGenerator<Node[]>;
}

const enveloped = (name: string, inside: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:v4="${NAMESPACE}"><soapenv:Header/><soapenv:Body><v4:${name}Request>${inside}</v4:${name}Request></soapenv:Body></soapenv:Envelope>`;

const element = (name: string, value: string | number) => `<v4:${name}>${value}</v4:${name}>`;
const entriesOf = ({ article, unlisted, articlePrices }: Node) => [article, unlisted, articlePrices].flatMap((entries) => listOf(entries));
const momentOf = (moment: Date) => moment.toISOString().replace(/\.\d+Z$/, 'Z');

export function createArticleService(
  access: ArticleAccess,
  options: SoapOptions & { log?: TaskLogger; pageSize?: number } = {}
): ArticleService {
  const { pageSize = PAGE_SIZE, log } = options;
  const post = soapCaller(access, options);

  async function ask(name: string, inside: string): Promise<Node> {
    const body = await post(name, enveloped(name, inside), { timeoutMs: TIMEOUT_MS });
    const answer = body[`${name}Response`];
    if (answer === undefined) throw new MoeveError(`What answered ${name} is not MÖVE's article service of version 4. Check its address.`);
    return nodeOf(answer) ?? {};
  }

  /**
   * MÖVE's document says neither whether pages count from 0 or from 1 nor what one outside of them answers, and MÖVE may
   * refuse one it has. A list cut short would look like a good run, so a refused page is taken for the end only where
   * nothing of it can be read in smaller ones and MÖVE still hands out the one before; every doubt fails the run.
   */
  async function* pages(name: string, since: Date): AsyncGenerator<Node> {
    const sent = (page: number, size: number) =>
      ask(
        name,
        element('companyId', access.companyId) +
          element('storeId', access.storeId) +
          element('changesSince', momentOf(since)) +
          element('paging', element('pageNumber', page) + element('pageSize', size))
      );
    /** A whole page is asked for again once: what refused it may have passed. */
    const pageOf = (page: number, size = pageSize) =>
      sent(page, size).catch((error: unknown) => {
        if (error instanceof MoeveFault && size === pageSize) return sent(page, size);
        throw error;
      });
    const partSize = Math.ceil(pageSize / PARTS);
    let first = 0;

    /** The number of the smaller page that begins where a whole one does. */
    const startOf = (page: number, size: number) => ((page - first) * pageSize) / size + first;

    /** The entries of a page; undefined where MÖVE refuses it. */
    async function entriesAt(page: number, size = pageSize): Promise<string[] | undefined> {
      try {
        return entriesOf(await pageOf(page, size)).map((entry) => JSON.stringify(entry));
      } catch (error) {
        if (error instanceof MoeveFault) return undefined;
        throw error;
      }
    }

    /** One by one too, as an article MÖVE cannot read spoils each page it is on. */
    async function hasEntries(page: number): Promise<boolean> {
      for (const size of new Set([partSize, 1])) {
        for (let part = 0; part < Math.min(PARTS, pageSize / size); part += 1)
          if ((await entriesAt(startOf(page, size) + part, size))?.length) return true;
      }
      return false;
    }

    /** Asked for as a smaller page: where MÖVE refuses every small one, those of the refused page say nothing. */
    const stillAnswers = (page: number) => entriesAt(Math.max(0, startOf(page, partSize)), partSize);

    /** Counting from 1, a small page 1 is the beginning of a large one; counting from 0 they have nothing in common. */
    async function isCountedFromOne(refusal: MoeveFault): Promise<boolean> {
      const page = await entriesAt(1);
      if (!page) throw refusal;
      if (page.length === 0) {
        if (await hasEntries(0)) return false;
        // Where MÖVE refuses every small page, nothing found in them says nothing.
        if (!(await entriesAt(1, partSize))) throw refusal;
        return true;
      }
      const part = (await entriesAt(1, pageSize / 2)) ?? [];
      return part.length > 0 && part.every((entry) => page.includes(entry));
    }

    let before = '';
    let empty = 0;
    let answered: number | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      let answer: Node;
      try {
        answer = await pageOf(page);
      } catch (error) {
        if (!(error instanceof MoeveFault)) throw error;
        if (page === 0 && (await isCountedFromOne(error))) {
          first = 1;
          log?.info('MÖVE refused page 0, so its pages are taken to count from 1', { name });
          continue;
        }
        if (page === 0 || (await hasEntries(page))) answer = await pageOf(page);
        // One that answers far behind the end does not refuse a page for being there.
        else if (answered === undefined || !(await stillAnswers(answered)) || (await entriesAt(page + FAR))) throw error;
        else {
          log?.info('MÖVE refused a page and has nothing there, which is taken for the end of the list', { name, page });
          return;
        }
      }
      answered = page;
      const entries = entriesOf(answer);
      if (entries.length === 0) {
        if (page === 0) first = 1;
        empty += 1;
        // MÖVE may leave out every entry of one page though more follow.
        if (empty === 2) return;
        continue;
      }
      const print = JSON.stringify(entries);
      if (print !== before) yield answer;
      else if (page > 1) return;
      // Page 0 was the nearest there is.
      else first = 1;
      empty = 0;
      before = print;
    }
    throw new MoeveError(`MÖVE did not come to an end of ${name}.`);
  }

  return {
    baseData: () => ask('getBaseData', element('companyId', access.companyId)),
    async *articles(since) {
      for await (const { article, unlisted } of pages('getArticles', since))
        yield { articles: nodesOf(article), unlisted: nodesOf(unlisted) };
    },
    async *prices(since) {
      for await (const { articlePrices } of pages('getPrices', since)) yield nodesOf(articlePrices);
    },
  };
}
