import type { TaskLogger } from '@laioutr-core/core-types/tasks';

/** The records one run names in its log for the same reason; its counts hold them all. */
const NAMED = 50;

/** A warning per record, for the first of them only. Each message has a number of its own, so none hides another. */
export function nameSome(log: TaskLogger) {
  const named = new Map<string, number>();
  return (message: string, fields: Record<string, string>) => {
    const count = (named.get(message) ?? 0) + 1;
    named.set(message, count);
    if (count <= NAMED) log.warn(message, fields);
  };
}
