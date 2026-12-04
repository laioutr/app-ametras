import type { LocationAddress } from '@laioutr-core/canonical-types';
import type { OpeningHours } from '@laioutr-core/core-types/common';
import type { z } from 'zod/v4';

/** The package name, which every settings error leads with; written out so the build can load this without reading JSON. */
export const APP_NAME = '@laioutr-app/ametras';

export const AMETRAS_FEATURES = [
  'stock',
  'orders',
  'appointments',
  'customerCard',
  'coupons',
  'selectionOrders',
  'addressLookup',
  'newsletter',
] as const;

export type AmetrasFeature = (typeof AMETRAS_FEATURES)[number];

/** Unless a field says otherwise, keys are Laioutr-side identifiers and values the MÖVE codes. */
export interface AmetrasCodeMappings {
  salutation?: Record<string, string>;
  country?: Record<string, string>;
  meansOfPayment?: Record<string, string>;
  deliveryCode?: Record<string, string>;
  typeOfDeliveryKey?: Record<string, string>;
  position?: { priceCode?: string; planningCode?: string; code1?: string };
  /** MÖVE order status code to the canonical order status, in place of the documented meaning. */
  orderStatus?: Record<string, string>;
  /** MÖVE order status code to the canonical delivery status of the whole order, in place of the documented meaning. */
  orderDeliveryStatus?: Record<string, string>;
  /** MÖVE position status code to the canonical delivery status, in place of the documented meaning. */
  positionStatus?: Record<string, string>;
  /** MÖVE order status code to the label an order shows as its status. */
  statusLabels?: Record<string, string>;
  /** MÖVE day-time code, such as `V`, to the day part and the label it shows. */
  dayTime?: Record<string, AmetrasDayTime>;
  /** MÖVE coupon type to a coupon kind. */
  couponType?: Record<string, string>;
  /** MÖVE asset code of a coupon to a coupon status. */
  couponStatus?: Record<string, string>;
}

export interface AmetrasDayTime {
  dayPart: string;
  label: string;
}

export const CUSTOMER_CARD_OPERATIONS = ['createCustomerCard', 'createCustomerCard002'] as const;
export const CUSTOMER_CARD_MEDIA = ['D', 'P'] as const;

export interface AmetrasCustomerCardOptions {
  /** The MÖVE operation that issues a card; `createCustomerCard002` exists only on some installations. Defaults to `createCustomerCard`. */
  createOperation?: (typeof CUSTOMER_CARD_OPERATIONS)[number];
  /** `D` for a digital card, `P` for a plastic one. Defaults to `D`. */
  medium?: (typeof CUSTOMER_CARD_MEDIA)[number];
  /** Where MÖVE records the card was issued. Defaults to `S`, the shop. */
  origin?: string;
}

export interface AmetrasAppointmentOptions {
  /** How often one request for delivery dates may ask MÖVE, five dates at a time. Defaults to 6. */
  maxDateRequests?: number;
  /** The MÖVE day-time code a delivery is booked with when the customer names none; MÖVE requires one. */
  defaultDayTimeCode?: string;
}

export const DEFAULT_MAX_DATE_REQUESTS = 6;

export interface AmetrasAddressLookupOptions {
  /** The country, as a key of `codeMappings.country`, an address lookup searches when the request names none. */
  defaultCountry?: string;
}

/** MÖVE's newsletter Dummy holds ten channels of two characters each. */
export const MAX_NEWSLETTER_CHANNELS = 10;

export interface AmetrasNewsletterOptions {
  /** The value MÖVE's newsletter flag is set to on a subscription. Defaults to `J`. */
  flag?: string;
  /** Up to ten MÖVE channel codes of two characters, written in order into the channels of the flag's Dummy. */
  channels?: string[];
}

export type StoreAddress = z.infer<typeof LocationAddress>;

export const STORE_KINDS = ['warehouse', 'showroom', 'other'] as const;

export interface AmetrasStore {
  /** The MÖVE store key, which is also the number MÖVE gives the store's storehouse location. */
  key: number;
  name: string;
  kind: (typeof STORE_KINDS)[number];
  /** MÖVE's storehouse letter, such as `L` for a warehouse: a stock row of `L` and 501 belongs to store 501. */
  storehouseLocationCode?: string;
  /** Whole units held back from sale at this store. */
  safetyStock?: number;
  /** Delivery code plus place-of-dispatch number of the pickups handed out here, such as `H501`. */
  dispatchKeys?: string[];
  /** The place-of-dispatch code a handed-over order collected here is booked with, in place of `pickupDispatch.code`. */
  dispatchCode?: string;
  /** The place-of-dispatch number a handed-over order collected here is booked with, in place of `pickupDispatch.number`. */
  dispatchNumber?: number;
  address?: StoreAddress;
  openingHours?: OpeningHours;
}

/** How a payment provider's transaction reference is written into MÖVE's additional payment information. */
export interface AmetrasPaymentReference {
  /** Text put before the reference, such as `RefNr `. */
  prefix?: string;
  /** Keeps only the reference's last characters, before the prefix is added. */
  lastChars?: number;
}

/** MÖVE's place of dispatch: a code, such as `L`, and a number. */
export interface AmetrasDispatch {
  code: string;
  number: number;
}

export const DEFAULT_PICKUP_DISPATCH: Readonly<AmetrasDispatch> = { code: 'L', number: 1 };

export const DEFAULT_SHIPPING_PRICE_CODE = '1';

export const DEFAULT_TYPE_OF_INFORMATION = '1';

export const OUTSTANDING_SIGNS = ['negative', 'positive'] as const;
export type OutstandingSign = (typeof OUTSTANDING_SIGNS)[number];

export const SCHEDULING_SCOPES = ['partialDelivery', 'order'] as const;

/** Which positions must be ready before the customer may book a delivery or pickup appointment. */
export interface AmetrasSchedulingOptions {
  /** `partialDelivery`: every counted position of the same partial delivery; `order`: of the whole order. */
  scope?: (typeof SCHEDULING_SCOPES)[number];
  /** Stores whose positions are never scheduled by the customer. */
  kitchenStoreKeys?: number[];
  /** Suppliers whose positions do not count, such as internal ones. */
  skipSupplierNumbers?: number[];
  /** Asset codes whose positions do not count. Defaults to `['T']`. */
  skipAssetCodes?: string[];
  /** Whether MÖVE's delivery block J on the order holds back every appointment. Defaults to `true`. */
  excludeDeliveryBlocked?: boolean;
  /** Whether a position whose delivery or pickup date is already booked is closed to a new booking. Defaults to `true`. */
  excludeBooked?: boolean;
}

export const DEFAULT_SKIP_ASSET_CODES: readonly string[] = ['T'];

/** Order-block values that mean "cannot be ordered" when a retailer sets none of its own. */
export const DEFAULT_ORDER_BLOCK_CODES: readonly string[] = ['J'];

/** A secret field delivers text, so the headers arrive as a JSON string; a config file may hand an object. */
export const parseGatewayHeaders = (value: unknown): Record<string, string> | undefined => {
  const fail = () => new Error('The option "gatewayHeaders" must be a JSON object of header names to text values.');
  if (value === undefined || value === null) return undefined;
  let parsed = value;
  if (typeof value === 'string') {
    if (!value.trim()) return undefined;
    try {
      parsed = JSON.parse(value);
    } catch {
      throw fail();
    }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw fail();
  const entries = Object.entries(parsed);
  if (entries.some(([, header]) => typeof header !== 'string')) throw fail();
  return Object.fromEntries(entries) as Record<string, string>;
};

// fetch calls only http and https, and a space a copy and paste carried along would otherwise reach it as part of the URL.
const isHttpUrl = (text: string): boolean => {
  if (/\s/.test(text)) return false;
  try {
    return ['http:', 'https:'].includes(new URL(text).protocol);
  } catch {
    return false;
  }
};

/** MÖVE company numbers are positive, so 0 counts as missing like an empty endpoint. */
export const assertLiveConnection = (input: {
  appName: string;
  transport: 'live' | 'fixtures';
  endpoint?: string;
  companyId?: number;
  userName?: string;
  isBuilderPrepare: boolean;
}): void => {
  if (input.transport !== 'live' || input.isBuilderPrepare) return;
  for (const option of ['endpoint', 'companyId', 'userName'] as const) {
    if (!input[option]) {
      throw new Error(
        `${input.appName}: the option "${option}" is required when transport is "live". Set it in the app settings or use transport "fixtures".`
      );
    }
  }
  if (!isHttpUrl(input.endpoint!)) {
    throw new Error(
      `${input.appName}: the option "endpoint" must be an http or https URL without spaces, such as "https://moeve.example.com/gateway".`
    );
  }
};
