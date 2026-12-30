/** A store of MÖVE and the stock source in Productr it fills. */
export interface StockStore {
  /** As a person writes it: `501`, or `L501` for one storehouse of it. */
  name: string;
  storeKey: number;
  /** MÖVE's letter of a storehouse, such as `L`; without one, all of the store's count. */
  location?: string;
  source: string;
}

/** The setting `501=default, S501=showroom`. Several stores of one source are added up. */
export function stockStoresOf(setting: string): StockStore[] {
  const stores: StockStore[] = [];
  for (const part of setting.split(',').filter((written) => written.trim())) {
    const [, letter = '', key, source] = /^([A-Z]?)(\d{1,9})\s*=\s*(\S+)$/i.exec(part.trim()) ?? [];
    if (!key || !source) {
      throw new Error(`The setting Stores with stock does not fit at ${part.trim()}. Write it as 501=default, 502=showroom.`);
    }
    const location = letter.toUpperCase();
    const store = { name: `${location}${Number(key)}`, storeKey: Number(key), ...(location && { location }), source };
    const twice = stores.find((one) => one.storeKey === store.storeKey && (!one.location || !location || one.location === location));
    if (twice) {
      throw new Error(`The setting Stores with stock counts the stock of store ${twice.name} twice, with ${store.name}. Name it once.`);
    }
    stores.push(store);
  }
  return stores;
}

/** Fails where a source of the setting is none in Productr. */
export function checkSources(stores: readonly StockStore[], sources: readonly string[]) {
  const missing = [...new Set(stores.map(({ source }) => source))].filter((source) => !sources.includes(source));
  if (missing.length > 0) {
    throw new Error(`Productr has no stock source in use with the key ${missing.join(', ')}, which the setting Stores with stock names.`);
  }
}
