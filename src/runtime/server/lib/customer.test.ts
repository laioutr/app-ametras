import { createHooks } from 'hookable';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveCustomerNumber } from './customer';
import { UnauthenticatedError } from '@laioutr-core/canonical-types/ecommerce';
import type { H3Event } from 'h3';
import type { NitroRuntimeHooks } from 'nitropack/types';

const event = { path: '/api/orchestr' } as unknown as H3Event;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolveCustomerNumber', () => {
  it('returns the customer number an identity provider sets on the hook', async () => {
    const hooks = createHooks<NitroRuntimeHooks>();
    hooks.hook('ametras:customer:resolve', ({ event: received, result }) => {
      expect(received).toBe(event);
      result.value = 301;
    });

    await expect(resolveCustomerNumber(hooks, event)).resolves.toBe(301);
  });

  it('waits for an asynchronous provider', async () => {
    const hooks = createHooks<NitroRuntimeHooks>();
    hooks.hook('ametras:customer:resolve', async ({ result }) => {
      await Promise.resolve();
      result.value = 302;
    });

    await expect(resolveCustomerNumber(hooks, event)).resolves.toBe(302);
  });

  it('rejects with UnauthenticatedError, without a warning, when no provider answers', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const hooks = createHooks<NitroRuntimeHooks>();
    hooks.hook('ametras:customer:resolve', () => {});

    await expect(resolveCustomerNumber(hooks, event)).rejects.toBeInstanceOf(UnauthenticatedError);
    await expect(resolveCustomerNumber(createHooks<NitroRuntimeHooks>(), event)).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([0, -5, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, '301'])(
    'rejects with UnauthenticatedError and warns when the provider sets %j',
    async (value) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const hooks = createHooks<NitroRuntimeHooks>();
      hooks.hook('ametras:customer:resolve', ({ result }) => {
        result.value = value as number;
      });

      await expect(resolveCustomerNumber(hooks, event)).rejects.toBeInstanceOf(UnauthenticatedError);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('ametras:customer:resolve'));
    }
  );

  it('ignores a provider registered under another hook name', async () => {
    const hooks = createHooks<Record<string, (payload: { result: { value?: number } }) => void>>();
    hooks.hook('ametras:customer:resolved', ({ result }) => {
      result.value = 301;
    });

    await expect(resolveCustomerNumber(hooks as never, event)).rejects.toBeInstanceOf(UnauthenticatedError);
  });
});
