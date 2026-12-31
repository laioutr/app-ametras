import { moeveTimeOf } from '../moeve/time';

const HOUR_MS = 3_600_000;
/** Runs an hour apart read what changed in more than one of them, so that a run that failed costs nothing. */
const LOOKED_BACK_MS = 3 * HOUR_MS;
/** Before any MÖVE noted a change of an article. */
const EVER = new Date('1970-01-01T00:00:00Z');

/**
 * From when on a run reads changes. In the given hours of MÖVE's day it reads everything: what was missed for longer comes
 * then, and prices begin and end without a change being noted.
 */
export function changesSince(now: Date, hoursOfEverything: readonly number[], everything?: boolean) {
  const hour = Math.floor(moeveTimeOf(now).time / 10_000);
  const isEverything = everything ?? hoursOfEverything.includes(hour);
  return { since: isEverything ? EVER : new Date(now.getTime() - LOOKED_BACK_MS), isEverything };
}
