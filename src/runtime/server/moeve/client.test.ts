import { describe, expect, it } from 'vitest';
import { moeveAccessOf } from './access';
import { createMoeveClient, type MoeveAccess } from './client';
import { MoeveError } from './moeveError';
import { MoeveRefusal } from './moeveRefusal';
import { moeveAnswering, refusal, soap } from '../../../../test/fakes';

const access: MoeveAccess = {
  url: 'https://moeve.example.test/hidden-path',
  companyId: 7,
  userName: 'A&B <shop>',
  headers: { 'x-api-key': 'hidden-key' },
};
const opened = (inside: string) => soap('fetchSessionId', 'fetchSessionId_out', inside);
const session = opened('<outputFetchSessionId><companyId>7</companyId><sessionId>S-1</sessionId></outputFetchSessionId>');
const signingIn = (answer: string | Response) => createMoeveClient(access, moeveAnswering({ fetchSessionId: answer })).signIn();

describe('signIn', () => {
  it('asks for a session once, with the company, the user and the gateway’s header', async () => {
    const moeve = moeveAnswering({ fetchSessionId: session });
    const client = createMoeveClient(access, moeve);

    expect(await Promise.all([client.signIn(), client.signIn()])).toEqual(['S-1', 'S-1']);

    expect(moeve.sent).toHaveLength(1);
    const [{ body, init }] = moeve.sent as [(typeof moeve.sent)[number]];
    expect(body).toContain(
      '<fetchSessionId_in><inputFetchSessionId><userName>A&amp;B &lt;shop&gt;</userName></inputFetchSessionId>' +
        '<session><companyId>7</companyId><dialogName>Laioutr</dialogName></session></fetchSessionId_in>'
    );
    expect(new Headers(init.headers).get('x-api-key')).toBe('hidden-key');
    expect(init.redirect).toBe('manual');
  });

  it('asks again after a failed one', async () => {
    const answers: Record<string, string> = {};
    const client = createMoeveClient(access, moeveAnswering(answers));
    await expect(client.signIn()).rejects.toThrow(MoeveError);
    answers.fetchSessionId = session;
    await expect(client.signIn()).resolves.toBe('S-1');
  });

  it('names MÖVE’s code and words of a refusal', async () => {
    const refused = signingIn(opened(refusal(7017, 'Zugriff verweigert')));
    await expect(refused).rejects.toThrow(MoeveRefusal);
    await expect(refused).rejects.toThrow('fetchSessionId with code 7017: Zugriff verweigert');
  });

  it.each([
    ['a session without an id', opened('<outputFetchSessionId><sessionId> </sessionId></outputFetchSessionId>'), 'opened no session'],
    ['nothing found', opened(refusal(18, 'Keine Daten')), 'opened no session'],
    ['its own timeout', opened(refusal(9999, 'Timeout')), 'took too long'],
    ['a page that is not MÖVE', '<html><body>Login</body></html>', "not MÖVE's web service"],
    ['an answer with a document type', `<!DOCTYPE x [<!ENTITY a "b">]>${session}`, "not MÖVE's web service"],
    ['the answer of another operation', soap('fetchItem', 'fetchItem_out', ''), 'cannot be read'],
    ['a gateway that refuses', new Response('', { status: 403 }), 'Check the header'],
    ['a redirect', new Response('', { status: 302 }), 'unexpected answer'],
    [
      'a fault',
      new Response('<Envelope><Body><Fault><faultstring>kaputt</faultstring></Fault></Body></Envelope>', { status: 500 }),
      'could not carry out fetchSessionId: kaputt',
    ],
  ])('fails for %s', async (_what, answer, words) => {
    await expect(signingIn(answer)).rejects.toThrow(words);
  });

  it('names neither the address nor the header when nothing answers', async () => {
    const failed = await createMoeveClient(access, moeveAnswering({}))
      .signIn()
      .catch((error: unknown) => String(error));
    expect(failed).toContain('did not answer');
    expect(failed).not.toContain('hidden');
  });
});

describe('moeveAccessOf', () => {
  const given = { moeveUrl: access.url, moeveCompanyId: '7', moeveUserName: 'shop', moeveHeaderName: '', moeveHeaderValue: '' };

  it('takes an access without a header', () => {
    expect(moeveAccessOf(given)).toEqual({ url: access.url, companyId: 7, userName: 'shop' });
  });

  it.each([
    [{ moeveUrl: 'http://moeve.example.test' }, 'MÖVE address'],
    [{ moeveUrl: 'moeve' }, 'MÖVE address'],
    [{ moeveCompanyId: '1a' }, 'company number'],
    [{ moeveHeaderName: 'x-api-key' }, 'need each other'],
    [{ moeveHeaderName: 'x api', moeveHeaderValue: 'k' }, 'name of a header'],
  ])('refuses %o', (wrong, words) => {
    expect(() => moeveAccessOf({ ...given, ...wrong })).toThrow(words);
  });
});
