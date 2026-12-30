import { MoeveError } from './moeveError';
import { MoeveFault } from './moeveFault';

/** So many requests in a row without an answer speak for a side being down. */
const MAX_IN_ROW = 3;

/**
 * Tells a run over many records when to give up: after several without an answer in a row, or where, at its end, none
 * was answered. A record MÖVE refuses or cannot carry out is answered: those behind it must not wait for it.
 */
export function silenceWatch() {
  let inRow = 0;
  let failed = 0;
  let last: unknown;
  let hasAnswer = false;
  return {
    hasAnswer: () => hasAnswer,
    answered() {
      inRow = 0;
      hasAnswer = true;
    },
    /** Throws the error itself once it is time to give up. */
    failed(error: unknown, isSilent = error instanceof MoeveError && !(error instanceof MoeveFault)) {
      last = error;
      failed += 1;
      inRow = isSilent ? inRow + 1 : 0;
      if (inRow >= MAX_IN_ROW) throw error;
    },
    /** `least` failures without a single answer are the run's own failure. */
    end(least = MAX_IN_ROW) {
      if (!hasAnswer && failed >= least) throw last;
    },
  };
}
