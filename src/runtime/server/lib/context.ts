import { customerNumberFor } from './customer';
import { moeveClientOf } from './moeve-client';
import type { AmetrasConfig } from './config';
import type { H3Event } from 'h3';
import type { NitroApp } from 'nitropack/types';

/** Orchestr merges every app's request context into one object, so everything of this app sits under its own key. */
export const ametrasRequestContext = (config: AmetrasConfig, hooks: NitroApp['hooks'], event: H3Event, audience: string | undefined) => ({
  ametras: {
    moeve: moeveClientOf(config),
    config,
    customerNumber: customerNumberFor(hooks, event, audience),
  },
});
