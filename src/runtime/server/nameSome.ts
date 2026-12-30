import type { TaskLogger } from '@laioutr-core/core-types/tasks';

/** The records one run names in its log; its counts hold them all. */
const NAMED = 50;

/** A warning per record, for the first of them only. */
export function nameSome(log: TaskLogger) {
  let named = 0;
  return (message: string, fields: Record<string, string>) => {
    if ((named += 1) <= NAMED) log.warn(message, fields);
  };
}
