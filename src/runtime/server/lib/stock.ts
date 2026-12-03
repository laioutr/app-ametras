import { parseVariantId } from './variant-id';
import type { AmetrasConfig } from './config';
import type { AmetrasStore } from '../../shared/config';
import type { IncomingStockPosition, StockHierarchy } from '../../shared/tokens/stock';
import type {
  OutputFetchItem,
  OutputFetchItemReservation,
  OutputFetchItemStores,
  OutputFetchPositionsOfStock,
  OutputFetchStockInformationDebitHierarchy,
} from '../moeve';
import type { ProductVariantAvailability } from '@laioutr-core/canonical-types/entity/product-variant';
import type { StockLevelBase } from '@laioutr-core/canonical-types/entity/stock-level';
import type { StockLocationBase } from '@laioutr-core/canonical-types/entity/stock-location';
import type { EntityComponentType } from '@laioutr-core/core-types/orchestr';
import { approximateDateFromMoeve, approximateDateRange, dateFromMoeve, quantityFromMoeve } from '../moeve';

export type StockConfig = Pick<AmetrasConfig, 'currency' | 'amountsWithDecimalPoint' | 'stores' | 'orderBlockCodes'>;
type Store = NonNullable<StockConfig['stores']>[number];

type Availability = EntityComponentType<typeof ProductVariantAvailability>;
type AvailabilityStatus = Availability['status'];

/** A storehouse row of `fetchItem` or `fetchItemStores`; only the latter reports blocked stock. */
type StockRow = OutputFetchItem & Pick<OutputFetchItemStores, 'blockedStock'>;

type LocatedRow = Pick<OutputFetchItem, 'numberOfStorehouseLocation' | 'storehouseLocationCode'>;

// MÖVE writes stock quantities with two implied decimals, as it does prices.
const QUANTITY_DECIMALS = 2;

const quantityOf = (raw: string | undefined, config: StockConfig): number => quantityFromMoeve(raw, QUANTITY_DECIMALS, config) ?? 0;

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

export const storeOf = <S extends Pick<AmetrasStore, 'key' | 'storehouseLocationCode'>>(
  row: LocatedRow,
  stores: readonly S[]
): S | undefined =>
  stores.find(
    (store) =>
      store.key === row.numberOfStorehouseLocation &&
      (store.storehouseLocationCode === undefined || store.storehouseLocationCode === row.storehouseLocationCode?.trim())
  );

/**
 * The rows that count, grouped by store. Without configured stores every storehouse location counts on its own and
 * nothing is held back; with them, a row of no configured store is someone else's stock.
 */
const countedGroups = <R extends LocatedRow>(rows: readonly R[], config: StockConfig): { rows: R[]; safetyStock: number }[] => {
  const stores = config.stores ?? [];
  if (!stores.length) return rows.map((row) => ({ rows: [row], safetyStock: 0 }));
  const groups = new Map<Store, R[]>();
  for (const row of rows) {
    const store = storeOf(row, stores);
    if (store) groups.set(store, [...(groups.get(store) ?? []), row]);
  }
  return [...groups].map(([store, storeRows]) => ({ rows: storeRows, safetyStock: store.safetyStock ?? 0 }));
};

const sellable = (rows: readonly StockRow[], safetyStock: number, config: StockConfig) =>
  Math.max(0, sum(rows.map((row) => quantityOf(row.availableStock, config))) - safetyStock);

const isBlocked = (code: string | undefined, config: StockConfig) => {
  const value = code?.trim();
  return !!value && config.orderBlockCodes.includes(value);
};

/** Stock sells first; without it, stock on order can be bought ahead unless an order block forbids ordering. */
export const statusOf = (stock: { available: number; ordered: number; blocked: boolean }): AvailabilityStatus => {
  if (stock.available > 0) return 'inStock';
  if (!stock.blocked && stock.ordered > 0) return 'backorder';
  return 'outOfStock';
};

/** The variant's availability across the counted stores; `undefined` when MÖVE has no stock rows for it. */
export const availabilityOf = (rows: readonly StockRow[], config: StockConfig): Pick<Availability, 'status' | 'quantity'> | undefined => {
  if (!rows.length) return undefined;
  const groups = countedGroups(rows, config);
  const available = sum(groups.map((group) => sellable(group.rows, group.safetyStock, config)));
  const ordered = sum(groups.flatMap((group) => group.rows.map((row) => quantityOf(row.orderStock, config))));
  // The block is a property of the article; any row carrying it is enough.
  const blocked = rows.some((row) => isBlocked(row.orderBlock, config));
  const status = statusOf({ available, ordered, blocked });
  return { status, quantity: status === 'inStock' ? available : 0 };
};

export const stockLevelOf = (
  rows: readonly StockRow[],
  store: Pick<AmetrasStore, 'key' | 'safetyStock'>,
  config: StockConfig
): EntityComponentType<typeof StockLevelBase> => {
  const available = sellable(rows, store.safetyStock ?? 0, config);
  const incoming = sum(rows.map((row) => quantityOf(row.orderStock, config)));
  // Blocked stock is in the store although it cannot be sold, so it counts as on hand.
  const onHand = Math.max(0, sum(rows.map((row) => quantityOf(row.availableStock, config) + quantityOf(row.blockedStock, config))));
  const blocked = rows.some((row) => isBlocked(row.orderBlock, config));
  return { status: statusOf({ available, ordered: incoming, blocked }), onHand, available, incoming };
};

export const reservedOf = (rows: readonly OutputFetchItemReservation[], config: StockConfig): number =>
  sum(countedGroups(rows, config).flatMap((group) => group.rows.map((row) => quantityOf(row.quantity, config))));

export const stockHierarchyOf = (output: OutputFetchStockInformationDebitHierarchy, config: StockConfig): StockHierarchy => ({
  warehouse: quantityOf(output.warehouseStock, config),
  warehouseOrdered: quantityOf(output.warehouseOrderStock, config),
  exhibition: quantityOf(output.exhibitionStock, config),
  exhibitionOrdered: quantityOf(output.exhibitionOrderStock, config),
  dropship: quantityOf(output.dropshipStock, config),
  orderBlock: isBlocked(output.funktionOrderLock, config),
});

/** An exact date, or the first day of an ISO week or month third, since MÖVE may only promise the latter. */
export const deliveryDateOf = (raw: number | string | undefined): string | undefined => {
  const exact = dateFromMoeve(raw);
  if (exact) return exact;
  const approximate = approximateDateFromMoeve(raw);
  return approximate && approximateDateRange(approximate).earliest;
};

export const incomingPositionOf = (row: OutputFetchPositionsOfStock, config: StockConfig): IncomingStockPosition => ({
  quantity: quantityOf(row.quantity, config),
  orderNumber: row.orderNumber,
  expectedDelivery: deliveryDateOf(row.dateOfExpectedDelivery),
  confirmedDelivery: deliveryDateOf(row.dateOfExpectedDeliveryOnConfirmation),
  receiptDate: dateFromMoeve(row.receiptDate),
});

const DAY_MS = 86_400_000;

const isWeekend = (date: Date) => date.getUTCDay() === 0 || date.getUTCDay() === 6;

/** The date `days` working days (Monday to Friday) after `today`; no holiday calendar applies. */
export const addWorkingDays = (today: Date, days: number): Date => {
  let date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  for (let left = days; left > 0;) {
    date = new Date(date.getTime() + DAY_MS);
    if (!isWeekend(date)) left--;
  }
  // Nothing is dispatched at the weekend, so a count that lands on one ends on the Monday.
  while (isWeekend(date)) date = new Date(date.getTime() + DAY_MS);
  return date;
};

export const availabilityDateOf = (
  deliveryType: string | undefined,
  handlingDays: Readonly<Record<string, number>> | undefined,
  today: Date
): Date | undefined => {
  const days =
    deliveryType !== undefined && handlingDays && Object.hasOwn(handlingDays, deliveryType) ? handlingDays[deliveryType] : undefined;
  return days === undefined ? undefined : addWorkingDays(today, days);
};

export const stockLevelIdOf = (variantId: string, storeKey: number): string => `${variantId}@${storeKey}`;

export const parseStockLevelId = (id: string): { variantId: string; storeKey: number } | undefined => {
  const at = id.lastIndexOf('@');
  const variantId = id.slice(0, at);
  const storeKey = id.slice(at + 1);
  if (at < 0 || !parseVariantId(variantId) || !/^\d+$/.test(storeKey)) return undefined;
  return { variantId, storeKey: Number(storeKey) };
};

export const stockLocationIdOf = (storeKey: number): string => String(storeKey);

const LOCATION_TYPES = { warehouse: 'warehouse', showroom: 'store', other: undefined } as const;

export const stockLocationOf = (store: Pick<AmetrasStore, 'key' | 'name' | 'kind'>): EntityComponentType<typeof StockLocationBase> => ({
  name: store.name,
  code: String(store.key),
  type: LOCATION_TYPES[store.kind],
  externalId: String(store.key),
});
