import type { AmetrasConfig } from './config';
import type { MoeveClient } from '../moeve';
import { createMoeveClient } from '../moeve';

/**
 * A new client per request: the client keeps the MÖVE session it signed in with, and a fresh one per request means an
 * expired session never outlives the request that met it.
 */
export const moeveClientOf = (config: AmetrasConfig): MoeveClient =>
  createMoeveClient({
    endpoint: config.endpoint,
    companyId: config.companyId,
    dialogName: config.dialogName,
    userName: config.userName,
    headers: config.gatewayHeaders && { ...config.gatewayHeaders },
    timeoutMs: config.timeoutMs,
    transport: config.transport,
  });
