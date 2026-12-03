import { variantIdOf } from './variant-id';
import type { AmetrasConfig } from './config';
import type { OrderDetails, OrderItemScheduling } from '../../shared/tokens/order';
import type { OutputFetchTenPositionsOfSalesContract002List, OutputFetchTenSalesContracts } from '../moeve';
import type { WellKnownOrderStatus } from '@laioutr-core/canonical-types';
import type {
  OrderAddresses,
  OrderBase,
  OrderCost,
  OrderDeliveries,
  OrderState,
  WellKnownDeliveryStatus,
} from '@laioutr-core/canonical-types/entity/order';
import type { OrderItemBase, OrderItemCost, OrderItemFulfillment } from '@laioutr-core/canonical-types/entity/order-item';
import type { Money, OpeningHours } from '@laioutr-core/core-types/common';
import type { EntityComponentType } from '@laioutr-core/core-types/orchestr';
import {
  approximateDateFromMoeve,
  approximateDateRange,
  dateFromMoeve,
  MOEVE_TIME_ZONE,
  moneyFromMoeve,
  quantityFromMoeve,
  timeFromMoeve,
} from '../moeve';

/** A row of `fetchTenSalesContracts`, which carries every field of the sales contract head plus its type and number. */
export type OrderHead = OutputFetchTenSalesContracts;
export type OrderPosition = OutputFetchTenPositionsOfSalesContract002List;

export type OrderConfig = Pick<
  AmetrasConfig,
  'currency' | 'amountsWithDecimalPoint' | 'codeMappings' | 'stores' | 'outstandingSign' | 'scheduling'
>;
type Store = NonNullable<OrderConfig['stores']>[number];

type MailingAddress = NonNullable<EntityComponentType<typeof OrderAddresses>['billing']>;
type Delivery = EntityComponentType<typeof OrderDeliveries>['deliveries'][number];
type Tracking = NonNullable<Delivery['tracking']>;

// MÖVE writes position quantities with two implied decimals, as it does stock.
const QUANTITY_DECIMALS = 2;

const DELIVERY_CODES = new Set(['C', 'F']);
const PICKUP_CODES = new Set(['H', 'Z']);
// The documented scheduling rule excludes positions of these asset codes.
const UNSCHEDULABLE_ASSET_CODES = new Set(['R', 'S']);
const DELIVERY_BLOCK = 'J';
const KITCHEN_ASSET_CODE = 'K';

const codeOf = (raw: string | undefined): string => raw?.trim() ?? '';

const textOf = (raw: string | undefined): string | undefined => raw?.trim() || undefined;

const warn = (message: string) => console.warn(`[ametras] orders: ${message}`);

const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

const wholeNumberOf = (text: string | undefined): number | undefined => {
  if (!text || !/^\d+$/.test(text)) return undefined;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : undefined;
};

export const orderIdOf = (head: Pick<OrderHead, 'typeOfSalesContract' | 'numberOfSalesContract'>): string =>
  `${head.typeOfSalesContract}-${head.numberOfSalesContract}`;

export const parseOrderId = (id: string): { typeOfSalesContract: number; numberOfSalesContract: number } | undefined => {
  const match = /^(\d+)-(\d+)$/.exec(id);
  const typeOfSalesContract = wholeNumberOf(match?.[1]);
  const numberOfSalesContract = wholeNumberOf(match?.[2]);
  return typeOfSalesContract === undefined || numberOfSalesContract === undefined ?
      undefined
    : { typeOfSalesContract, numberOfSalesContract };
};

export const orderItemIdOf = (orderId: string, positionNumber: number): string => `${orderId}-${positionNumber}`;

export const parseOrderItemId = (id: string): { orderId: string; positionNumber: number } | undefined => {
  const match = /^(\d+-\d+)-(\d+)$/.exec(id);
  const positionNumber = wholeNumberOf(match?.[2]);
  if (!match || positionNumber === undefined || !parseOrderId(match[1]!)) return undefined;
  return { orderId: match[1]!, positionNumber };
};

/** MÖVE fills every page of ten with empty rows, which carry no date or article. */
export const isListedHead = (head: Pick<OrderHead, 'dateOfSalesContract'>): boolean => head.dateOfSalesContract !== 0;

export const isListedPosition = (position: Pick<OrderPosition, 'itemNumber'>): boolean => position.itemNumber !== 0;

export const newestFirst = <H extends Pick<OrderHead, 'dateOfSalesContract' | 'time' | 'numberOfSalesContract'>>(
  heads: readonly H[]
): H[] =>
  [...heads].sort(
    (a, b) => b.dateOfSalesContract - a.dateOfSalesContract || b.time - a.time || b.numberOfSalesContract - a.numberOfSalesContract
  );

const DELIVERY_STATUSES: Partial<Record<number, WellKnownDeliveryStatus>> = {
  8: 'delivered',
  9: 'partially-shipped',
  10: 'delivered',
  20: 'cancelled',
};

/** Every other order status code is a delivery still under way. */
export const deliveryStatusOf = (code: number): WellKnownDeliveryStatus => DELIVERY_STATUSES[code] ?? 'pending';

// On a position, 7 means its goods are not at the pickup location yet, which the customer sees as a delay.
const POSITION_DELIVERY_STATUSES: Partial<Record<number, WellKnownDeliveryStatus>> = { ...DELIVERY_STATUSES, 7: 'delayed' };

const ORDER_STATUSES: Partial<Record<number, WellKnownOrderStatus>> = {
  0: 'open',
  1: 'open',
  8: 'completed',
  10: 'completed',
  20: 'cancelled',
};

/** Once MÖVE has taken the order beyond "ordered", the retailer has accepted it, whatever stage its goods are at. */
export const orderStatusOf = (code: number): WellKnownOrderStatus => ORDER_STATUSES[code] ?? 'confirmed';

const mapped = (map: Readonly<Record<string, string>> | undefined, code: number): string | undefined =>
  map && Object.hasOwn(map, String(code)) ? map[String(code)] : undefined;

export const orderStateOf = (
  head: Pick<OrderHead, 'statusOfSalesContract'>,
  config: OrderConfig
): EntityComponentType<typeof OrderState> => {
  const code = head.statusOfSalesContract;
  return defined({
    status: mapped(config.codeMappings?.orderStatus, code) ?? orderStatusOf(code),
    statusLabel: mapped(config.codeMappings?.statusLabels, code),
    deliveryStatus: mapped(config.codeMappings?.orderDeliveryStatus, code) ?? deliveryStatusOf(code),
  });
};

export const positionDeliveryStatusOf = (status: string | undefined, config: OrderConfig): WellKnownDeliveryStatus | undefined => {
  const code = wholeNumberOf(codeOf(status));
  if (code === undefined) return undefined;
  return mapped(config.codeMappings?.positionStatus, code) ?? POSITION_DELIVERY_STATUSES[code] ?? 'pending';
};

/** What the customer still owes, as a positive amount; the retailer's MÖVE decides which sign of the bottom line that is. */
export const outstandingOf = (raw: string | undefined, config: OrderConfig): Money | undefined => {
  const bottomLine = moneyFromMoeve(raw, config);
  if (!bottomLine) return undefined;
  const open = config.outstandingSign === 'negative' ? -bottomLine.amount : bottomLine.amount;
  return open > 0 ? { amount: open, currency: bottomLine.currency } : undefined;
};

/** A kitchen order is planned with the customer in the store, so its positions are not read. */
export const isKitchenOrder = (head: Pick<OrderHead, 'assetCode'>): boolean => codeOf(head.assetCode) === KITCHEN_ASSET_CODE;

type SchedulingPosition = Pick<
  OrderPosition,
  | 'receiptDate'
  | 'dateOfDispatch'
  | 'assetCode'
  | 'deliveryCode'
  | 'storeKey'
  | 'supplier'
  | 'partialDeliveryCode'
  | 'scheduledDeliveryDate'
  | 'dateOfPickup'
>;
type SchedulingRules = OrderConfig['scheduling'];

/** Whether a position is delivered or picked up, by its delivery code; neither for any other code. */
export const appointmentKindOf = (position: Pick<SchedulingPosition, 'deliveryCode'>): 'delivery' | 'pickup' | undefined => {
  const code = codeOf(position.deliveryCode);
  if (DELIVERY_CODES.has(code)) return 'delivery';
  return PICKUP_CODES.has(code) ? 'pickup' : undefined;
};

const isCounted = (position: SchedulingPosition, rules: SchedulingRules) =>
  !rules.skipSupplierNumbers.includes(position.supplier) && !rules.skipAssetCodes.includes(codeOf(position.assetCode));

const isBooked = (position: SchedulingPosition, kind: 'delivery' | 'pickup') =>
  (kind === 'delivery' ? position.scheduledDeliveryDate : position.dateOfPickup) > 0;

/** The documented rule: the goods are in, not yet dispatched, of a schedulable asset code and delivery code, and not yet booked. */
const isReady = (position: SchedulingPosition, rules: SchedulingRules) => {
  const kind = appointmentKindOf(position);
  return (
    kind !== undefined &&
    position.receiptDate > 0 &&
    position.dateOfDispatch === 0 &&
    !UNSCHEDULABLE_ASSET_CODES.has(codeOf(position.assetCode)) &&
    !rules.kitchenStoreKeys.includes(position.storeKey) &&
    !(rules.excludeBooked && isBooked(position, kind))
  );
};

/**
 * Whether the customer may book a delivery or a pickup for `position`. The positions that ship together, its partial
 * delivery or with scope `order` the whole order, must all be ready, except those the retailer skips.
 */
export const schedulingOf = (
  position: SchedulingPosition,
  head: Pick<OrderHead, 'deliveryBlock'>,
  config: Pick<OrderConfig, 'scheduling'>,
  positions: readonly SchedulingPosition[] = [position]
): Pick<OrderItemScheduling, 'deliverySchedulable' | 'pickUpSchedulable'> => {
  const rules = config.scheduling;
  const together =
    rules.scope === 'order' ? positions : positions.filter((each) => each.partialDeliveryCode === position.partialDeliveryCode);
  const schedulable =
    !(rules.excludeDeliveryBlocked && codeOf(head.deliveryBlock) === DELIVERY_BLOCK) &&
    isCounted(position, rules) &&
    isReady(position, rules) &&
    together.filter((each) => isCounted(each, rules)).every((each) => isReady(each, rules));
  const kind = appointmentKindOf(position);
  return { deliverySchedulable: schedulable && kind === 'delivery', pickUpSchedulable: schedulable && kind === 'pickup' };
};

export const dispatchKeyOf = (head: Pick<OrderHead, 'deliveryCode' | 'placeOfDispatchNumber'>): string | undefined => {
  const code = codeOf(head.deliveryCode);
  return code && head.placeOfDispatchNumber > 0 ? `${code}${head.placeOfDispatchNumber}` : undefined;
};

/** The store a pickup is collected from; a delivery has none. */
export const pickupStoreOf = (
  head: Pick<OrderHead, 'deliveryCode' | 'placeOfDispatchNumber'>,
  orderId: string,
  config: Pick<OrderConfig, 'stores'>
): Store | undefined => {
  if (!PICKUP_CODES.has(codeOf(head.deliveryCode))) return undefined;
  const key = dispatchKeyOf(head);
  const store = key === undefined ? undefined : config.stores?.find((each) => each.dispatchKeys?.includes(key));
  if (!store)
    warn(
      `order "${orderId}" is collected at dispatch key ${key ?? '(none)'}, which no store lists in dispatchKeys; left out its pickup location.`
    );
  return store;
};

const offsetFormat = new Intl.DateTimeFormat('en-US', { timeZone: MOEVE_TIME_ZONE, timeZoneName: 'longOffset' });

const offsetMinutesAt = (instant: number): number => {
  const name = offsetFormat.formatToParts(new Date(instant)).find((part) => part.type === 'timeZoneName')?.value ?? '';
  const match = /([+-])(\d{2}):(\d{2})/.exec(name);
  return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
};

const pad = (value: number) => String(value).padStart(2, '0');

const instantOf = (date: string, time: string): string => {
  const wallClock = Date.parse(`${date}T${time}Z`);
  // The offset of the wall-clock time read as UTC is off only near a switch of summer time; reading it again settles that.
  const offset = offsetMinutesAt(wallClock - offsetMinutesAt(wallClock) * 60_000);
  const absolute = Math.abs(offset);
  return `${date}T${time}${offset < 0 ? '-' : '+'}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`;
};

export const orderBaseOf = (
  head: Pick<OrderHead, 'numberOfSalesContract' | 'dateOfSalesContract' | 'time'>
): EntityComponentType<typeof OrderBase> => {
  const date = dateFromMoeve(head.dateOfSalesContract);
  if (!date) throw new Error(`dateOfSalesContract ${head.dateOfSalesContract} is no date`);
  return { number: String(head.numberOfSalesContract), placedAt: instantOf(date, timeFromMoeve(head.time) ?? '00:00:00') };
};

export const orderCostOf = (
  head: Pick<OrderHead, 'invoiceAmount'>,
  config: OrderConfig
): EntityComponentType<typeof OrderCost> | undefined => {
  const total = moneyFromMoeve(head.invoiceAmount, config);
  return total && { total };
};

/** `codeMappings` maps Laioutr to MÖVE, so an answer is read back by the key whose value MÖVE sent. */
const laioutrKeyOf = (map: Readonly<Record<string, string>> | undefined, moeveCode: string): string | undefined =>
  map && Object.entries(map).find(([, code]) => code === moeveCode)?.[0];

const countryCodeOf = (raw: string | undefined, config: OrderConfig): string | undefined => {
  const code = codeOf(raw);
  if (!code) return undefined;
  return laioutrKeyOf(config.codeMappings?.country, code) ?? (/^[A-Z]{2}$/.test(code) ? code : undefined);
};

interface AddressFields {
  salutationCode: number;
  firstName?: string;
  lastName?: string;
  street?: string;
  postalCode?: string;
  city?: string;
  country?: string;
}

const addressOf = (fields: AddressFields, which: string, orderId: string, config: OrderConfig): MailingAddress | undefined => {
  const address1 = textOf(fields.street);
  const postalCode = textOf(fields.postalCode);
  const city = textOf(fields.city);
  if (!address1 && !postalCode && !city) return undefined;
  const lastName = textOf(fields.lastName);
  const countryCode = countryCodeOf(fields.country, config);
  const missing = Object.entries({ street: address1, postCode: postalCode, place: city, surname: lastName, country: countryCode })
    .filter(([, value]) => value === undefined)
    .map(([field]) => field);
  if (missing.length) {
    warn(
      `order "${orderId}": left out the ${which} address, which has no readable ${missing.join(', ')} (country "${codeOf(fields.country)}").`
    );
    return undefined;
  }
  return defined({
    salutation: fields.salutationCode > 0 ? laioutrKeyOf(config.codeMappings?.salutation, String(fields.salutationCode)) : undefined,
    firstName: textOf(fields.firstName) ?? '',
    lastName: lastName!,
    address1: address1!,
    postalCode: postalCode!,
    city: city!,
    countryCode: countryCode!,
  });
};

export const orderAddressesOf = (head: OrderHead, orderId: string, config: OrderConfig): EntityComponentType<typeof OrderAddresses> =>
  defined({
    billing: addressOf(
      {
        salutationCode: head.salutationCode,
        firstName: head.prenameOfCustomer,
        lastName: head.surnameOfCustomer,
        street: head.street,
        postalCode: head.postCode,
        city: head.nameOfPlace,
        country: head.countryCode,
      },
      'billing',
      orderId,
      config
    ),
    shipping: addressOf(
      {
        salutationCode: head.deliverySalutationCode,
        firstName: head.deliveryPrenameOfCustomer,
        lastName: head.deliverySurnameOfCustomer,
        street: head.deliveryStreet,
        postalCode: head.deliveryPostCode,
        city: head.deliveryNameOfPlace,
        country: head.deliveryCountryCode,
      },
      'delivery',
      orderId,
      config
    ),
  });

type DeliveryWindow = Required<NonNullable<Delivery['expectedDelivery']>> & {
  precision: NonNullable<OrderItemScheduling['expectedDeliveryPrecision']>;
};

/** MÖVE writes the expected delivery as an exact day, an ISO week or a part of a month. */
const deliveryWindowOf = (raw: number): DeliveryWindow | undefined => {
  const exact = dateFromMoeve(raw);
  if (exact) return { earliest: exact, latest: exact, precision: 'day' };
  const approximate = approximateDateFromMoeve(raw);
  return approximate && { ...approximateDateRange(approximate), precision: approximate.kind };
};

const nonZero = (raw: string | undefined, config: OrderConfig): Money | undefined => {
  const money = moneyFromMoeve(raw, config);
  return money && money.amount !== 0 ? money : undefined;
};

const pickupLocationOf = (store: Store) =>
  defined({
    storeKey: store.key,
    name: store.name,
    // The settings are frozen, which makes their lists readonly; nothing downstream writes to them.
    openingHours: store.openingHours as OpeningHours | undefined,
  });

export const orderDetailsOf = (head: OrderHead, orderId: string, config: OrderConfig): OrderDetails => {
  const financingAmount = nonZero(head.financingAmount, config);
  const rates = head.countOfRatesForFinancing > 0 ? head.countOfRatesForFinancing : undefined;
  const pickupStore = pickupStoreOf(head, orderId, config);
  return defined({
    deposit: nonZero(head.agreedAmountOfDeposit, config),
    depositDueDate: dateFromMoeve(head.agreedDateOfDeposit),
    outstanding: outstandingOf(head.bottomLineOfSalesContract, config),
    financing: financingAmount || rates ? defined({ amount: financingAmount, rates }) : undefined,
    deliveryBlocked: codeOf(head.deliveryBlock) === DELIVERY_BLOCK,
    kitchenOrder: isKitchenOrder(head),
    placeOfDispatch:
      head.placeOfDispatchNumber > 0 ?
        defined({
          code: textOf(head.placeOfDispatchCode),
          number: head.placeOfDispatchNumber,
          pickupLocation: pickupStore && pickupLocationOf(pickupStore),
        })
      : undefined,
    codes: defined({
      status: head.statusOfSalesContract,
      deliveryCode: textOf(head.deliveryCode),
      assetCode: textOf(head.assetCode),
      dayTimeCode: textOf(head.dayTimeCode),
      deliveryBlock: textOf(head.deliveryBlock),
      salesContractBlock: textOf(head.codeOfSalesContractBlock),
      typeOfDeliveryKey: head.typeOfDeliveryKey > 0 ? head.typeOfDeliveryKey : undefined,
    }),
  });
};

export const positionVariantIdOf = (position: Pick<OrderPosition, 'itemNumber' | 'itemVersion'>): string | undefined => {
  if (position.itemNumber <= 0) return undefined;
  try {
    return variantIdOf(position.itemNumber, position.itemVersion);
  } catch {
    // A number beyond the article range is a text or service line, not an article.
    return undefined;
  }
};

const quantityOf = (position: Pick<OrderPosition, 'quantity'>, config: OrderConfig): number => {
  const quantity = quantityFromMoeve(position.quantity, QUANTITY_DECIMALS, config);
  if (quantity === undefined) throw new Error(`quantity "${position.quantity ?? ''}" is empty`);
  return quantity;
};

export const orderItemBaseOf = (position: OrderPosition, config: OrderConfig): EntityComponentType<typeof OrderItemBase> => {
  const code = positionVariantIdOf(position);
  // The shop texts are written for customers; MÖVE's own item texts are the fallback.
  const shopTitle = textOf(position.itemTextShop1);
  const title = shopTitle ?? textOf(position.itemText1) ?? code;
  if (!title) throw new Error(`item ${position.itemNumber} has no text`);
  return defined({
    type: code ? 'product' : 'custom',
    quantity: quantityOf(position, config),
    title,
    subtitle: shopTitle ? textOf(position.itemTextShop2) : textOf(position.itemText2),
    code,
  });
};

export const orderItemCostOf = (
  position: OrderPosition,
  itemId: string,
  config: OrderConfig
): EntityComponentType<typeof OrderItemCost> | undefined => {
  const single = moneyFromMoeve(position.unitPrice, config);
  if (!single) return undefined;
  const discounted = [position.positionSalesDiscount, position.positionSalesDiscountOfTotal].some((raw) => nonZero(raw, config));
  if (discounted) {
    warn(`order item "${itemId}": left out its cost, since how MÖVE's position discount reduces the total is not known.`);
    return undefined;
  }
  // A fractional quantity can give a fraction of a cent, which rounds like a till does.
  return { single, total: { amount: Math.round(single.amount * quantityOf(position, config)), currency: single.currency } };
};

export const orderItemFulfillmentOf = (position: OrderPosition, config: OrderConfig): EntityComponentType<typeof OrderItemFulfillment> => {
  const quantity = quantityOf(position, config);
  return {
    quantityShipped: position.dateOfDispatch > 0 ? quantity : 0,
    quantityReturned: position.dateOfGoodsReturnedFromCustomer > 0 ? quantity : 0,
  };
};

const webAddressOf = (raw: string | undefined): string | undefined => {
  const text = textOf(raw);
  if (!text) return undefined;
  try {
    const { protocol } = new URL(text);
    return protocol === 'https:' || protocol === 'http:' ? text : undefined;
  } catch {
    return undefined;
  }
};

const trackingOf = (position: Pick<OrderPosition, 'outputStruct'>): Tracking =>
  // MÖVE gives one link per row, which belongs to its first number.
  (position.outputStruct ?? []).flatMap((row) =>
    [textOf(row.trackingNumber1), textOf(row.trackingNumber2)]
      .filter((number): number is string => number !== undefined)
      .map((number, index) => defined({ number, url: index === 0 ? webAddressOf(row.url) : undefined }))
  );

export const orderItemSchedulingOf = (
  position: OrderPosition,
  head: OrderHead,
  positions: readonly OrderPosition[],
  config: OrderConfig
): OrderItemScheduling =>
  defined({
    ...schedulingOf(position, head, config, positions),
    deliveryDate: dateFromMoeve(position.scheduledDeliveryDate),
    pickUpDate: dateFromMoeve(position.dateOfPickup),
    expectedDeliveryPrecision: (deliveryWindowOf(position.dateOfExpectedDeliveryAccording) ?? deliveryWindowOf(head.deliveryDate))
      ?.precision,
  });

const SHIPPING_METHOD_KINDS: Readonly<Record<string, string>> = { C: 'local-delivery', F: 'local-delivery', H: 'pickup', Z: 'pickup' };

/** One status for the positions of a delivery; a cancelled position no longer ships, so it decides only when all are. */
const deliveryStatusOfAll = (statuses: readonly WellKnownDeliveryStatus[]): WellKnownDeliveryStatus | undefined => {
  if (!statuses.length) return undefined;
  const live = statuses.filter((status) => status !== 'cancelled');
  if (!live.length) return 'cancelled';
  if (live.every((status) => status === live[0])) return live[0];
  if (live.includes('delayed')) return 'delayed';
  return live.some((status) => ['shipped', 'partially-shipped', 'delivered'].includes(status)) ? 'partially-shipped' : 'pending';
};

const pickupAddressOf = (store: Store | undefined, orderId: string): MailingAddress | undefined => {
  if (!store) return undefined;
  if (!store.address) {
    warn(`order "${orderId}" is collected at store ${store.key}, which has no address; left out the address of its pickup.`);
    return undefined;
  }
  // A store is no person; the canonical address still asks for a name, so the store's name goes in as the company.
  return { ...store.address, firstName: '', lastName: '', company: store.name };
};

/**
 * The window of a partial delivery from its positions' own expected dates. Where they differ it runs from the first start
 * to the last end, when the whole delivery is in; without any readable date the order's window holds.
 */
export const partialDeliveryWindowOf = (
  partialDelivery: readonly Pick<OrderPosition, 'positionNumber' | 'dateOfExpectedDeliveryAccording'>[],
  head: Pick<OrderHead, 'deliveryDate'>,
  orderId: string
): NonNullable<Delivery['expectedDelivery']> | undefined => {
  const windows = partialDelivery.flatMap((position) => {
    const raw = position.dateOfExpectedDeliveryAccording;
    if (raw === 0) return [];
    const window = deliveryWindowOf(raw);
    if (!window) {
      warn(`order item "${orderItemIdOf(orderId, position.positionNumber)}": left out its expected delivery ${raw}, which is no MÖVE date.`);
    }
    return window ? [window] : [];
  });
  if (!windows.length) {
    const window = deliveryWindowOf(head.deliveryDate);
    return window && { earliest: window.earliest, latest: window.latest };
  }
  // ISO dates sort as text.
  return {
    earliest: windows.map((window) => window.earliest).sort()[0]!,
    latest: windows.map((window) => window.latest).sort().at(-1)!,
  };
};

const deliveryOf = (
  partialDelivery: readonly OrderPosition[],
  head: OrderHead,
  orderId: string,
  shipping: () => MailingAddress | undefined,
  config: OrderConfig
): Delivery => {
  const code = codeOf(partialDelivery[0]!.deliveryCode) || codeOf(head.deliveryCode);
  const kind = SHIPPING_METHOD_KINDS[code];
  const byNumber = new Map<string, Tracking[number]>();
  for (const each of partialDelivery.flatMap(trackingOf)) {
    const known = byNumber.get(each.number);
    if (!known) byNumber.set(each.number, each);
    else if (!known.url && each.url) byNumber.set(each.number, { ...known, url: each.url });
  }
  const tracking = [...byNumber.values()];
  return defined({
    status: deliveryStatusOfAll(
      partialDelivery
        .map((position) => positionDeliveryStatusOf(position.status, config))
        .filter((status): status is WellKnownDeliveryStatus => status !== undefined)
    ),
    shippingMethod:
      code ? defined({ kind, externalId: code, name: laioutrKeyOf(config.codeMappings?.deliveryCode, code) ?? code }) : undefined,
    tracking: tracking.length ? tracking : undefined,
    expectedDelivery: partialDeliveryWindowOf(partialDelivery, head, orderId),
    address:
      kind === 'pickup' ?
        pickupAddressOf(pickupStoreOf({ deliveryCode: code, placeOfDispatchNumber: head.placeOfDispatchNumber }, orderId, config), orderId)
      : shipping(),
    items: partialDelivery.map((position) => ({
      orderItemId: orderItemIdOf(orderId, position.positionNumber),
      quantity: quantityOf(position, config),
    })),
  });
};

/** One delivery for each of MÖVE's partial deliveries, the positions that ship together. */
export const orderDeliveriesOf = (
  head: OrderHead,
  orderId: string,
  positions: readonly OrderPosition[],
  config: OrderConfig
): EntityComponentType<typeof OrderDeliveries> => {
  const partialDeliveries = new Map<number, OrderPosition[]>();
  for (const position of positions) {
    partialDeliveries.set(position.partialDeliveryCode, [...(partialDeliveries.get(position.partialDeliveryCode) ?? []), position]);
  }
  let shipping: { address: MailingAddress | undefined } | undefined;
  const shippingAddress = () => (shipping ??= { address: orderAddressesOf(head, orderId, config).shipping }).address;
  const deliveries = [...partialDeliveries.entries()].flatMap(([partialDelivery, members]) => {
    try {
      return [deliveryOf(members, head, orderId, shippingAddress, config)];
    } catch (error) {
      warn(`order "${orderId}": left out partial delivery ${partialDelivery}: ${(error as Error)?.message ?? String(error)}`);
      return [];
    }
  });
  return { deliveries };
};
