import type { TaskLogger } from '@laioutr-core/core-types/tasks';
import { createCheckoutrClient } from '../checkoutr/client';
import { moeveAccessOf } from '../moeve/access';
import { createMoeveClient } from '../moeve/client';
import { settingsIfSet } from '../settings';

/** What a task needs to exchange orders; undefined, and said in its log, where none are exchanged yet. */
export function ordersAccessOf(runtimeConfig: Record<string, unknown>, { log, signal }: { log: TaskLogger; signal: AbortSignal }) {
  const settings = settingsIfSet(runtimeConfig, log);
  if (!settings) return undefined;
  if (!settings.checkoutrToken) {
    log.info('No orders are exchanged: the settings name no Checkoutr token');
    return undefined;
  }
  const clients = {
    moeve: createMoeveClient(moeveAccessOf(settings), { signal }),
    checkoutr: createCheckoutrClient(settings.checkoutrToken, { signal }),
  };
  return { settings, clients };
}
