import { describe, expect, it, vi } from 'vitest';

// The definition each handler hands to orchestr, which is where its precedence is declared.
vi.mock('../middleware/defineAmetras', () => ({
  defineAmetrasQuery: (definition: object) => definition,
  defineAmetrasLink: (definition: object) => definition,
  defineAmetrasComponentResolver: (definition: object) => definition,
  defineAmetrasAction: (_token: unknown, _run: unknown, options?: object) => ({ ...options }),
}));

const orderOf = async (path: string): Promise<number | undefined> =>
  ((await import(path)) as { default: { order?: number } }).default.order;

describe('provider precedence', () => {
  // A commerce app beside this one keeps orders and availability unless the project picks MÖVE.
  it.each([
    './order/all.query',
    './order/by-id.query',
    './order/items.link',
    './order-item/product-variant.link',
    './order/base.resolver',
    './order/cost.resolver',
    './order/deliveries.resolver',
    './order-item/base.resolver',
    './order-item/cost.resolver',
    './product-variant/availability.resolver',
    './newsletter/subscribe.action',
  ])('registers %s below the default', async (path) => {
    expect(await orderOf(path)).toBe(-10);
  });

  it.each(['./order-item/detail.resolver', './product-variant/stock-details.resolver', './product-variant/stock-levels.link'])(
    'leaves %s, which only this app provides, at the default',
    async (path) => {
      expect(await orderOf(path)).toBeUndefined();
    }
  );
});
