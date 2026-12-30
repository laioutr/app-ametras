/** What the tests of the tasks share. */
export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

export function logger() {
  const lines: { message: string; fields?: Record<string, unknown> }[] = [];
  const add = (message: string, fields?: Record<string, unknown>) => {
    lines.push({ message, fields });
  };
  return { lines, info: add, warn: add, error: add, debug: add };
}

/** An answer of MÖVE to one operation; `inside` is what its part holds. */
export const soap = (operation: string, part: string, inside: string) =>
  `<?xml version="1.0"?><S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><ns2:${operation}Response xmlns:ns2="http://server.soap.moeve.ametras.com/"><${part}>${inside}</${part}></ns2:${operation}Response></S:Body></S:Envelope>`;

export const refusal = (code: number, message: string) => `<exception><code>${code}</code><message>${message}</message></exception>`;

/** MÖVE answering each operation with what is given for it, and what it was sent. */
export function moeveAnswering(answers: Record<string, string | Response>) {
  const sent: { operation: string; body: string; init: RequestInit }[] = [];
  const fetcher = (async (_url: string | URL | Request, init: RequestInit = {}) => {
    const body = String(init.body);
    const operation = /<ser:(\w+)>/.exec(body)![1]!;
    sent.push({ operation, body, init });
    const answer = answers[operation];
    if (answer === undefined) throw new TypeError('fetch failed');
    return typeof answer === 'string' ? new Response(answer) : answer.clone();
  }) as typeof fetch;
  return { sent, fetcher };
}
