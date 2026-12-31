import type { ListedPrice, PriceList, ProductrClient } from '../productr/client';
import { ProductrConflict } from '../productr/productrConflict';

/** A price in force, in minor units; without an end it applies until MÖVE takes it back. */
export interface Standing {
  amount: number;
  validTo: string | null;
}

const momentOf = (moment: string | null) => (moment === null ? null : Date.parse(moment));

/**
 * What an import cannot do for a price: give it an end, take it away, or tell that it is there already. A list is read once
 * a run, so that only what differs is written.
 */
export function standingPrices(productr: ProductrClient) {
  const lists = new Map<string, Promise<Map<string, ListedPrice[]>>>();

  async function read(list: PriceList) {
    const held = new Map<string, ListedPrice[]>();
    for (const price of await productr.pricesOf(list.id)) {
      // A price from a larger quantity is none of MÖVE's.
      if (price.minQuantity === 1) held.set(price.variantId, [...(held.get(price.variantId) ?? []), price]);
    }
    return held;
  }

  function pricesIn(list: PriceList) {
    const reading = lists.get(list.id) ?? read(list);
    lists.set(list.id, reading);
    return reading;
  }
  const isStanding = ({ validFrom }: ListedPrice) => validFrom === null;

  async function write(list: PriceList, variantId: string, wanted: Standing | undefined): Promise<boolean> {
    const held = await pricesIn(list);
    const current = held.get(variantId) ?? [];
    const standing = current.find(isStanding);
    if (wanted) {
      const { amount, validTo } = wanted;
      if (standing?.price.amount === amount && momentOf(standing.validTo) === momentOf(validTo)) return false;
      await productr.setPrice({ variantId, priceListId: list.id, amount, validTo });
      const set = { variantId, price: { amount }, minQuantity: 1, validFrom: null, validTo, originKind: 'connector' };
      held.set(variantId, [...current.filter((one) => one !== standing), set]);
      return true;
    }
    // One set on Productr's pages stays, and one that has ended does no harm. Of a connector's Productr does not say whose it is.
    if (standing?.originKind !== 'connector' || (momentOf(standing.validTo) ?? Infinity) <= Date.now()) return false;
    await productr.removePrice({ variantId, priceListId: list.id, amount: standing.price.amount });
    held.set(
      variantId,
      current.filter((one) => one !== standing)
    );
    return true;
  }

  return {
    async holds(list: PriceList, variantId: string, amount: number): Promise<boolean> {
      return (await pricesIn(list)).get(variantId)?.find(isStanding)?.price.amount === amount;
    },
    /** Makes the price what is wanted, or takes it away. Answers whether anything changed. */
    async settle(list: PriceList, variantId: string, wanted: Standing | undefined): Promise<boolean> {
      try {
        return await write(list, variantId, wanted);
      } catch (error) {
        if (!(error instanceof ProductrConflict)) throw error;
        // A person changed the price since the list was read.
        lists.delete(list.id);
        return write(list, variantId, wanted);
      }
    },
  };
}
