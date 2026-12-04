import { afterEach, describe, expect, it, vi } from 'vitest';
import { articlesOf, mapWithConcurrency, MOEVE_CONCURRENCY, resolvePerVariant } from './per-variant';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('mapWithConcurrency', () => {
  it('keeps at most the limit in flight and the results in input order', async () => {
    let inFlight = 0;
    let peak = 0;
    const results = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 5, async (value) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, (13 - value) % 4));
      inFlight--;
      return value * 10;
    });

    expect(peak).toBe(5);
    expect(results).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
  });

  it('answers an empty list without calling', async () => {
    const run = vi.fn();
    await expect(mapWithConcurrency([], 5, run)).resolves.toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('resolvePerVariant', () => {
  it('calls MÖVE with the article of each variant, five at a time', async () => {
    expect(MOEVE_CONCURRENCY).toBe(5);
    let inFlight = 0;
    let peak = 0;
    const ids = Array.from({ length: 9 }, (_, index) => `000000${index}-01`);
    const result = await resolvePerVariant('availability', ids, async ({ itemNumber, itemVersion }) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight--;
      return `${itemNumber}/${itemVersion}`;
    });

    expect(peak).toBe(5);
    expect(result.get('0000003-01')).toBe('3/1');
    expect(result.size).toBe(9);
  });

  it('leaves out a variant whose id is no MÖVE article id, with a warning naming it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const run = vi.fn(async () => 'stock');

    const result = await resolvePerVariant('availability', ['1234567-01', 'shopware-uuid'], run);

    expect([...result.keys()]).toEqual(['1234567-01']);
    expect(run).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"shopware-uuid"'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('availability'));
  });

  it('names every foreign variant id of one call in a single warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await resolvePerVariant('availability', ['uuid-a', '1234567-01', 'uuid-b'], async () => 'stock');

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/availability: left out 2 variants .*"uuid-a", "uuid-b"/);
  });

  it('leaves out a variant whose call fails, with a warning naming it and the reason, and keeps the others', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await resolvePerVariant('availability', ['1234567-01', '7654321-02'], async ({ itemNumber }) => {
      if (itemNumber === 7_654_321) throw new Error('MÖVE could not be reached for fetchItem');
      return 'stock';
    });

    expect([...result.keys()]).toEqual(['1234567-01']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('"7654321-02"');
    expect(warn.mock.calls[0]![0]).toContain('MÖVE could not be reached for fetchItem');
  });

  it('leaves out a variant the call answers nothing for, without a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await resolvePerVariant('availability', ['1234567-01'], async () => undefined);
    expect(result.size).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('articlesOf', () => {
  it('reads the MÖVE article of each variant id, quietly when every id is one', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(articlesOf('stock levels', ['1234567-01'])).toEqual([{ variantId: '1234567-01', itemNumber: 1234567, itemVersion: 1 }]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns once for a whole catalogue of foreign ids, with the count and the first few', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const foreign = Array.from({ length: 40 }, (_, index) => `uuid-${index}`);

    expect(articlesOf('stock levels', foreign)).toEqual([]);

    expect(warn).toHaveBeenCalledTimes(1);
    const [message] = warn.mock.calls[0]!;
    expect(message).toMatch(
      /stock levels: left out 40 variants whose ids are no MÖVE article ids \(NNNNNNN-NN\), such as "uuid-0", "uuid-1", "uuid-2"/
    );
    expect(message).not.toContain('"uuid-3"');
  });
});
