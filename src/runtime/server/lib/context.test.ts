import { createHooks } from 'hookable';
import { describe, expect, it } from 'vitest';
import { ametrasConfig } from './config';
import { ametrasRequestContext } from './context';
import type { H3Event } from 'h3';
import type { NitroRuntimeHooks } from 'nitropack/types';

const event = { path: '/api/orchestr' } as unknown as H3Event;
const config = ametrasConfig({
  defaultStoreKey: 10,
  dialogName: 'Laioutr',
  currency: 'EUR',
  amountsWithDecimalPoint: false,
  transport: 'fixtures',
  timeoutMs: 8000,
});

describe('ametrasRequestContext', () => {
  it('puts everything under the one key `ametras`, because orchestr merges every app into one context', () => {
    const context = ametrasRequestContext(config, createHooks<NitroRuntimeHooks>(), event, 'visitor');

    expect(Object.keys(context)).toEqual(['ametras']);
    expect(Object.keys(context.ametras).sort()).toEqual(['config', 'customerNumber', 'moeve']);
    expect(context.ametras.config).toBe(config);
  });

  it('wires the client and the audience-gated customer number', async () => {
    const hooks = createHooks<NitroRuntimeHooks>();
    hooks.hook('ametras:customer:resolve', ({ result }) => {
      result.value = 301;
    });

    const visitor = ametrasRequestContext(config, hooks, event, 'visitor').ametras;
    await expect(visitor.customerNumber()).resolves.toBe(301);
    await expect(visitor.moeve.echo('ping')).resolves.toBe('fixtures');
    await expect(ametrasRequestContext(config, hooks, event, 'shared').ametras.customerNumber()).rejects.toThrow('Unauthenticated');
  });

  it('builds a separate client per request', () => {
    const hooks = createHooks<NitroRuntimeHooks>();
    expect(ametrasRequestContext(config, hooks, event, 'visitor').ametras.moeve).not.toBe(
      ametrasRequestContext(config, hooks, event, 'visitor').ametras.moeve
    );
  });
});
