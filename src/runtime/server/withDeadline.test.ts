import { setTimeout } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { withDeadline } from './withDeadline';

const slow = (signal: AbortSignal) => setTimeout(5000, 'done', { signal });

it('ends a run that waits too long, and says so', async () => {
  await expect(withDeadline(new AbortController().signal, slow, 5)).rejects.toThrow('ended after 55 minutes');
});

it('leaves a failure of the run and an end from outside as they are', async () => {
  const signal = new AbortController().signal;
  await expect(withDeadline(signal, () => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
  const late = async () => {
    await setTimeout(20);
    throw new Error('cancelled');
  };
  await expect(withDeadline(AbortSignal.abort(), late, 5)).rejects.toThrow('cancelled');
  await expect(withDeadline(signal, async () => 'done')).resolves.toBe('done');
});
