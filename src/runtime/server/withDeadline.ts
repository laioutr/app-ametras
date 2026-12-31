/** Before the hour in which a task is ended from outside, which would leave no word of what it did not reach. */
const DEADLINE_MS = 55 * 60_000;

/** Runs with a signal that also ends it in time, wherever it waits, and says so. */
export async function withDeadline<T>(signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>, ms = DEADLINE_MS): Promise<T> {
  const deadline = AbortSignal.timeout(ms);
  try {
    return await run(AbortSignal.any([signal, deadline]));
  } catch (error) {
    if (!deadline.aborted || signal.aborted) throw error;
    throw new Error(
      'The run was ended after 55 minutes: MÖVE or Productr took too long. What it did not reach stays as it is in Productr.'
    );
  }
}
