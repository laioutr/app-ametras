import { moeveFixtures } from './fixtures/index';
import type { MoeveRawResult } from './envelope';

export const answerFromFixture = (op: string): MoeveRawResult => {
  const fixture = moeveFixtures[op];
  if (!fixture) {
    throw new Error(`The MÖVE fixtures have no answer for "${op}". Add fixtures/${op}.json and register it in fixtures/index.ts.`);
  }
  return {
    output: structuredClone(fixture.output),
    exceptions: (fixture.exception ?? []).map((entry) => ({ code: entry.code, message: entry.message ?? '' })),
    loopId: fixture.loopId,
  };
};
