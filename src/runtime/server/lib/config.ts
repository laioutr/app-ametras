import { parseVariantId } from './variant-id';
import { LocationAddress, WELL_KNOWN_ORDER_STATUSES } from '@laioutr-core/canonical-types';
import { WELL_KNOWN_DELIVERY_STATUSES } from '@laioutr-core/canonical-types/entity/order';
import { OpeningHours } from '@laioutr-core/core-types/common';
import type {
  AmetrasAddressLookupOptions,
  AmetrasAppointmentOptions,
  AmetrasCodeMappings,
  AmetrasCustomerCardOptions,
  AmetrasDayTime,
  AmetrasDispatch,
  AmetrasFeature,
  AmetrasNewsletterOptions,
  AmetrasPaymentReference,
  AmetrasSchedulingOptions,
  AmetrasStore,
  OutstandingSign,
  StoreAddress,
} from '../../shared/config';
import {
  AMETRAS_FEATURES,
  APP_NAME,
  assertLiveConnection,
  CUSTOMER_CARD_MEDIA,
  CUSTOMER_CARD_OPERATIONS,
  DEFAULT_MAX_DATE_REQUESTS,
  DEFAULT_ORDER_BLOCK_CODES,
  DEFAULT_PICKUP_DISPATCH,
  DEFAULT_SHIPPING_PRICE_CODE,
  DEFAULT_SKIP_ASSET_CODES,
  DEFAULT_TYPE_OF_INFORMATION,
  MAX_NEWSLETTER_CHANNELS,
  OUTSTANDING_SIGNS,
  parseGatewayHeaders,
  SCHEDULING_SCOPES,
  STORE_KINDS,
} from '../../shared/config';
import { WELL_KNOWN_COUPON_STATUSES } from '../../shared/tokens/coupon';
import { isInputField, isMoeveOperation } from '../moeve/input-fields';

/** The app's settings as the server reads them: validated, with secrets parsed, and frozen so no request can change them for the next. */
export interface AmetrasConfig {
  readonly endpoint: string;
  readonly companyId: number;
  readonly dialogName: string;
  readonly userName: string;
  readonly defaultStoreKey?: number;
  readonly currency: string;
  readonly amountsWithDecimalPoint: boolean;
  readonly gatewayHeaders?: Readonly<Record<string, string>>;
  readonly features?: Readonly<Partial<Record<AmetrasFeature, boolean>>>;
  readonly mandatoryFields?: Readonly<Record<string, readonly string[]>>;
  readonly codeMappings?: DeepReadonly<AmetrasCodeMappings>;
  readonly stores?: readonly DeepReadonly<AmetrasStore>[];
  readonly orderBlockCodes: readonly string[];
  readonly outstandingSign: OutstandingSign;
  readonly scheduling: DeepReadonly<Required<AmetrasSchedulingOptions>>;
  readonly customerCard: Readonly<Required<AmetrasCustomerCardOptions>>;
  readonly appointments: Readonly<Pick<Required<AmetrasAppointmentOptions>, 'maxDateRequests'> & AmetrasAppointmentOptions>;
  readonly addressLookup: Readonly<AmetrasAddressLookupOptions>;
  readonly newsletter: DeepReadonly<Required<AmetrasNewsletterOptions>>;
  readonly shippingCostArticles?: Readonly<Record<string, string>>;
  readonly shippingPriceCode: string;
  readonly priceCodeByShippingMethod?: Readonly<Record<string, string>>;
  readonly discountArticle?: string;
  readonly paymentReferences?: Readonly<Record<string, Readonly<AmetrasPaymentReference>>>;
  readonly pickupDispatch: Readonly<AmetrasDispatch>;
  readonly typeOfInformation: string;
  readonly transport: 'live' | 'fixtures';
  readonly timeoutMs: number;
}

type DeepReadonly<T> = { readonly [K in keyof T]: T[K] extends object ? DeepReadonly<T[K]> : T[K] };

const configError = (message: string) => new Error(`${APP_NAME}: ${message}`);

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
};

// A JSON copy detaches the nested settings from the runtime config object, whatever proxy Nuxt wraps it in.
const copyOf = <T>(value: unknown): T | undefined => (value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as T));

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const isWholeCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === 'string');

const isWholeCountList = (value: unknown): value is number[] => Array.isArray(value) && value.every(isWholeCount);

const readDispatchKeys = (value: unknown, at: string, claimed: Map<string, string>): string[] => {
  if (!isTextList(value) || value.some((key) => !key.trim())) {
    throw configError(`the option "${at}.dispatchKeys" must be a list of delivery code plus place-of-dispatch number, such as ["H501"].`);
  }
  // A pickup resolves to one store, so a key two stores list would pick one of them by chance.
  return value.map((raw) => {
    const key = raw.trim();
    const owner = claimed.get(key);
    if (owner !== undefined) throw configError(`the option "${at}.dispatchKeys" repeats ${key}, which ${owner} already lists.`);
    claimed.set(key, at);
    return key;
  });
};

const readStores = (value: unknown): AmetrasStore[] | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw configError('the option "stores" must be a list of stores.');
  const keys = new Set<number>();
  const dispatchKeys = new Map<string, string>();
  return value.map((entry: unknown, index) => {
    const at = `stores[${index}]`;
    if (!isRecord(entry)) throw configError(`the option "${at}" must be an object.`);
    const { key, name: storeName, kind, storehouseLocationCode, safetyStock, dispatchCode, dispatchNumber, address, openingHours } = entry;
    // StockLevel and StockLocation ids carry the key, so it must be unique and survive a round trip through text.
    if (!isWholeCount(key)) throw configError(`the option "${at}.key" must be the MÖVE store key, a non-negative integer.`);
    if (keys.has(key)) throw configError(`the option "${at}.key" repeats the store key ${key}.`);
    keys.add(key);
    if (typeof storeName !== 'string' || !storeName.trim()) throw configError(`the option "${at}.name" must be set.`);
    if (!STORE_KINDS.includes(kind as AmetrasStore['kind'])) {
      throw configError(`the option "${at}.kind" must be one of ${STORE_KINDS.join(', ')}.`);
    }
    if (storehouseLocationCode !== undefined && (typeof storehouseLocationCode !== 'string' || !storehouseLocationCode.trim())) {
      throw configError(`the option "${at}.storehouseLocationCode" must be MÖVE's storehouse letter, such as "L".`);
    }
    if (safetyStock !== undefined && !isWholeCount(safetyStock)) {
      throw configError(`the option "${at}.safetyStock" must be a whole number of units, 0 or more.`);
    }
    if (dispatchCode !== undefined && !isText(dispatchCode)) {
      throw configError(`the option "${at}.dispatchCode" must be MÖVE's place-of-dispatch code, such as "H".`);
    }
    if (dispatchNumber !== undefined && !isWholeCount(dispatchNumber)) {
      throw configError(`the option "${at}.dispatchNumber" must be MÖVE's place-of-dispatch number, a whole number.`);
    }
    if (address !== undefined && !LocationAddress.safeParse(address).success) {
      throw configError(
        `the option "${at}.address" must be an address with address1, city, postalCode and an ISO countryCode such as "DE".`
      );
    }
    if (openingHours !== undefined && !OpeningHours.safeParse(openingHours).success) {
      throw configError(
        `the option "${at}.openingHours" must be opening hours with a schedule by ISO weekday, such as {"1": [{"start": "10:00", "end": "19:00"}]}.`
      );
    }
    return {
      key,
      name: storeName,
      kind: kind as AmetrasStore['kind'],
      ...(storehouseLocationCode === undefined ? {} : { storehouseLocationCode: storehouseLocationCode.trim() }),
      ...(safetyStock === undefined ? {} : { safetyStock }),
      ...(entry.dispatchKeys === undefined ? {} : { dispatchKeys: readDispatchKeys(entry.dispatchKeys, at, dispatchKeys) }),
      ...(dispatchCode === undefined ? {} : { dispatchCode: dispatchCode.trim() }),
      ...(dispatchNumber === undefined ? {} : { dispatchNumber }),
      ...(address === undefined ? {} : { address: address as StoreAddress }),
      ...(openingHours === undefined ? {} : { openingHours: openingHours as OpeningHours }),
    };
  });
};

const readCodeMap = (value: unknown, option: string, allowed?: readonly string[]): Record<string, string> | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) throw configError(`the option "codeMappings.${option}" must be an object of MÖVE code to value.`);
  for (const [code, mapped] of Object.entries(value)) {
    if (typeof mapped !== 'string' || (allowed && !allowed.includes(mapped))) {
      throw configError(`the option "codeMappings.${option}.${code}" must be ${allowed ? `one of ${allowed.join(', ')}` : 'text'}.`);
    }
  }
  return value as Record<string, string>;
};

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

const readDayTimes = (value: unknown): Record<string, AmetrasDayTime> | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value))
    throw configError('the option "codeMappings.dayTime" must be an object of MÖVE day-time code to day part and label.');
  for (const [code, mapped] of Object.entries(value)) {
    if (!isRecord(mapped) || !isText(mapped.dayPart) || !isText(mapped.label)) {
      throw configError(
        `the option "codeMappings.dayTime.${code}" must be {"dayPart": "…", "label": "…"}, such as {"dayPart": "morning", "label": "Morning"}.`
      );
    }
  }
  return value as Record<string, AmetrasDayTime>;
};

const POSITION_CODES = ['priceCode', 'planningCode', 'code1'] as const;

const readPositionCodes = (value: unknown): AmetrasCodeMappings['position'] => {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) {
    throw configError(
      'the option "codeMappings.position" must be an object, such as {"priceCode": "3", "planningCode": "L", "code1": "K"}.'
    );
  }
  for (const [code, mapped] of Object.entries(value)) {
    if (!POSITION_CODES.includes(code as (typeof POSITION_CODES)[number])) {
      throw configError(`the option "codeMappings.position.${code}" names no position code; codes are ${POSITION_CODES.join(', ')}.`);
    }
    if (typeof mapped !== 'string') throw configError(`the option "codeMappings.position.${code}" must be text.`);
  }
  return value as AmetrasCodeMappings['position'];
};

const CODE_MAPPINGS = {
  salutation: (value: unknown) => readCodeMap(value, 'salutation'),
  country: (value: unknown) => readCodeMap(value, 'country'),
  meansOfPayment: (value: unknown) => readCodeMap(value, 'meansOfPayment'),
  deliveryCode: (value: unknown) => readCodeMap(value, 'deliveryCode'),
  typeOfDeliveryKey: (value: unknown) => readCodeMap(value, 'typeOfDeliveryKey'),
  position: readPositionCodes,
  orderStatus: (value: unknown) => readCodeMap(value, 'orderStatus', WELL_KNOWN_ORDER_STATUSES),
  orderDeliveryStatus: (value: unknown) => readCodeMap(value, 'orderDeliveryStatus', WELL_KNOWN_DELIVERY_STATUSES),
  positionStatus: (value: unknown) => readCodeMap(value, 'positionStatus', WELL_KNOWN_DELIVERY_STATUSES),
  statusLabels: (value: unknown) => readCodeMap(value, 'statusLabels'),
  dayTime: readDayTimes,
  couponType: (value: unknown) => readCodeMap(value, 'couponType'),
  couponStatus: (value: unknown) => readCodeMap(value, 'couponStatus', WELL_KNOWN_COUPON_STATUSES),
} satisfies Record<keyof AmetrasCodeMappings, (value: unknown) => unknown>;

// A misspelt map name would otherwise leave its codes unread, and the handover would refuse every order for a code it lacks.
const readCodeMappings = (value: unknown): AmetrasCodeMappings | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) throw configError('the option "codeMappings" must be an object.');
  const mappings: Record<string, unknown> = {};
  for (const [option, map] of Object.entries(value)) {
    if (!Object.hasOwn(CODE_MAPPINGS, option)) {
      throw configError(
        `the option "codeMappings.${option}" names no code mapping; mappings are ${Object.keys(CODE_MAPPINGS).join(', ')}.`
      );
    }
    const read = CODE_MAPPINGS[option as keyof AmetrasCodeMappings](map);
    if (read !== undefined) mappings[option] = read;
  }
  return mappings as AmetrasCodeMappings;
};

const readOutstandingSign = (value: unknown): OutstandingSign => {
  if (value === undefined || value === null) return 'negative';
  if (!OUTSTANDING_SIGNS.includes(value as OutstandingSign)) {
    throw configError(`the option "outstandingSign" must be one of ${OUTSTANDING_SIGNS.join(', ')}.`);
  }
  return value as OutstandingSign;
};

const readScheduling = (value: unknown): Required<AmetrasSchedulingOptions> => {
  if (value !== undefined && value !== null && !isRecord(value)) throw configError('the option "scheduling" must be an object.');
  const {
    scope = 'partialDelivery',
    kitchenStoreKeys = [],
    skipSupplierNumbers = [],
    skipAssetCodes = DEFAULT_SKIP_ASSET_CODES,
    excludeDeliveryBlocked = true,
    excludeBooked = true,
  } = (value ?? {}) as Record<string, unknown>;
  if (!SCHEDULING_SCOPES.includes(scope as (typeof SCHEDULING_SCOPES)[number])) {
    throw configError(`the option "scheduling.scope" must be one of ${SCHEDULING_SCOPES.join(', ')}.`);
  }
  if (!isWholeCountList(kitchenStoreKeys)) throw configError('the option "scheduling.kitchenStoreKeys" must be a list of MÖVE store keys.');
  if (!isWholeCountList(skipSupplierNumbers)) {
    throw configError('the option "scheduling.skipSupplierNumbers" must be a list of MÖVE supplier numbers.');
  }
  if (!isTextList(skipAssetCodes))
    throw configError('the option "scheduling.skipAssetCodes" must be a list of MÖVE asset codes, such as ["T"].');
  for (const [option, flag] of Object.entries({ excludeDeliveryBlocked, excludeBooked })) {
    if (typeof flag !== 'boolean') throw configError(`the option "scheduling.${option}" must be true or false.`);
  }
  return {
    scope: scope as Required<AmetrasSchedulingOptions>['scope'],
    kitchenStoreKeys: [...kitchenStoreKeys],
    skipSupplierNumbers: [...skipSupplierNumbers],
    skipAssetCodes: skipAssetCodes.map((code) => code.trim()),
    excludeDeliveryBlocked: excludeDeliveryBlocked as boolean,
    excludeBooked: excludeBooked as boolean,
  };
};

const readCustomerCard = (value: unknown): Required<AmetrasCustomerCardOptions> => {
  if (value !== undefined && value !== null && !isRecord(value)) throw configError('the option "customerCard" must be an object.');
  const { createOperation = 'createCustomerCard', medium = 'D', origin = 'S' } = (value ?? {}) as Record<string, unknown>;
  if (!CUSTOMER_CARD_OPERATIONS.includes(createOperation as (typeof CUSTOMER_CARD_OPERATIONS)[number])) {
    throw configError(`the option "customerCard.createOperation" must be one of ${CUSTOMER_CARD_OPERATIONS.join(', ')}.`);
  }
  if (!CUSTOMER_CARD_MEDIA.includes(medium as (typeof CUSTOMER_CARD_MEDIA)[number])) {
    throw configError(`the option "customerCard.medium" must be one of ${CUSTOMER_CARD_MEDIA.join(', ')}.`);
  }
  if (!isText(origin)) throw configError('the option "customerCard.origin" must be the MÖVE origin code, such as "S".');
  return {
    createOperation: createOperation as Required<AmetrasCustomerCardOptions>['createOperation'],
    medium: medium as Required<AmetrasCustomerCardOptions>['medium'],
    origin: origin.trim(),
  };
};

const readAppointments = (value: unknown): AmetrasConfig['appointments'] => {
  if (value !== undefined && value !== null && !isRecord(value)) throw configError('the option "appointments" must be an object.');
  const { maxDateRequests = DEFAULT_MAX_DATE_REQUESTS, defaultDayTimeCode } = (value ?? {}) as Record<string, unknown>;
  if (!isWholeCount(maxDateRequests) || maxDateRequests < 1) {
    throw configError('the option "appointments.maxDateRequests" must be a whole number of requests, 1 or more.');
  }
  if (defaultDayTimeCode !== undefined && !isText(defaultDayTimeCode)) {
    throw configError('the option "appointments.defaultDayTimeCode" must be a MÖVE day-time code, such as "G".');
  }
  return { maxDateRequests, ...(defaultDayTimeCode === undefined ? {} : { defaultDayTimeCode: defaultDayTimeCode.trim() }) };
};

// A switch the server cannot read as a boolean fails the start: the text "false" would otherwise switch a feature on.
const readFeatures = (value: unknown): Partial<Record<AmetrasFeature, boolean>> | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) throw configError('the option "features" must be an object of feature to true or false.');
  for (const [feature, flag] of Object.entries(value)) {
    if (!AMETRAS_FEATURES.includes(feature as AmetrasFeature)) {
      throw configError(`the option "features.${feature}" names no feature; features are ${AMETRAS_FEATURES.join(', ')}.`);
    }
    if (typeof flag !== 'boolean') {
      throw configError(`the option "features.${feature}" must be true or false, not a ${flag === null ? 'null' : typeof flag}.`);
    }
  }
  return value as Partial<Record<AmetrasFeature, boolean>>;
};

const readAddressLookup = (value: unknown): AmetrasAddressLookupOptions => {
  if (value !== undefined && value !== null && !isRecord(value)) throw configError('the option "addressLookup" must be an object.');
  const { defaultCountry } = (value ?? {}) as Record<string, unknown>;
  if (defaultCountry === undefined) return {};
  if (typeof defaultCountry !== 'string' || !/^[A-Z]{2}$/.test(defaultCountry)) {
    throw configError('the option "addressLookup.defaultCountry" must be a two-letter country code, such as "DE".');
  }
  return { defaultCountry };
};

const readNewsletter = (value: unknown): Required<AmetrasNewsletterOptions> => {
  if (value !== undefined && value !== null && !isRecord(value)) throw configError('the option "newsletter" must be an object.');
  const { flag = 'J', channels = [] } = (value ?? {}) as Record<string, unknown>;
  if (!isText(flag)) throw configError('the option "newsletter.flag" must be the value MÖVE sets its newsletter flag to, such as "J".');
  const codes = isTextList(channels) ? channels.map((code) => code.trim()) : undefined;
  if (!codes || codes.length > MAX_NEWSLETTER_CHANNELS || codes.some((code) => code.length === 0 || code.length > 2)) {
    throw configError(
      `the option "newsletter.channels" must be a list of at most ${MAX_NEWSLETTER_CHANNELS} MÖVE channel codes of one or two characters.`
    );
  }
  return { flag: flag.trim(), channels: codes };
};

const readOrderBlockCodes = (value: unknown): string[] => {
  if (value === undefined || value === null) return [...DEFAULT_ORDER_BLOCK_CODES];
  if (!Array.isArray(value) || value.some((code) => typeof code !== 'string')) {
    throw configError('the option "orderBlockCodes" must be a list of MÖVE order-block values, such as ["K", "V"].');
  }
  return value.map((code: string) => code.trim());
};

// The handover checks these fields against the order, so a name MÖVE's input does not have would never be checked.
const readMandatoryFields = (value: unknown): Record<string, string[]> | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value))
    throw configError('the option "mandatoryFields" must be an object of MÖVE operation to a list of its input fields.');
  for (const [operation, fields] of Object.entries(value)) {
    const at = `mandatoryFields.${operation}`;
    if (!isMoeveOperation(operation))
      throw configError(`the option "${at}" names no MÖVE operation; operation names start lower-case, such as "createCustomer".`);
    if (!isTextList(fields)) throw configError(`the option "${at}" must be a list of the operation's input fields.`);
    const unknown = fields.filter((field) => !isInputField(operation, field));
    if (unknown.length) {
      throw configError(
        `the option "${at}" lists ${unknown.join(', ')}, which ${operation} does not take; nested fields are joined by a dot.`
      );
    }
  }
  return value as Record<string, string[]>;
};

const readTextMap = (
  value: unknown,
  option: string,
  shape: { key: string; value: string },
  check: (text: string) => boolean = isText
): Record<string, string> | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) throw configError(`the option "${option}" must be an object of ${shape.key} to ${shape.value}.`);
  for (const [key, mapped] of Object.entries(value)) {
    if (typeof mapped !== 'string' || !check(mapped.trim())) throw configError(`the option "${option}.${key}" must be ${shape.value}.`);
  }
  return Object.fromEntries(Object.entries(value as Record<string, string>).map(([key, mapped]) => [key, mapped.trim()]));
};

const isArticleId = (text: string) => parseVariantId(text) !== undefined;

const readArticle = (value: unknown): string => {
  if (typeof value !== 'string' || !isArticleId(value.trim())) {
    throw configError('the option "discountArticle" must be a MÖVE article id, such as "9999999-95".');
  }
  return value.trim();
};

const readText = (value: unknown, option: string, fallback: string, example: string): string => {
  if (value === undefined || value === null) return fallback;
  if (!isText(value)) throw configError(`the option "${option}" must be ${example}.`);
  return value.trim();
};

const readPaymentReferences = (value: unknown): Record<string, AmetrasPaymentReference> | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value))
    throw configError('the option "paymentReferences" must be an object of means of payment to {"prefix", "lastChars"}.');
  for (const [payment, rule] of Object.entries(value)) {
    const valid =
      isRecord(rule) &&
      (rule.prefix === undefined || typeof rule.prefix === 'string') &&
      (rule.lastChars === undefined || (isWholeCount(rule.lastChars) && rule.lastChars > 0));
    if (!valid) {
      throw configError(
        `the option "paymentReferences.${payment}" must be {"prefix": "…", "lastChars": …}, with lastChars a whole number of characters, 1 or more.`
      );
    }
  }
  return value as Record<string, AmetrasPaymentReference>;
};

const readPickupDispatch = (value: unknown): AmetrasDispatch => {
  if (value === undefined || value === null) return { ...DEFAULT_PICKUP_DISPATCH };
  if (!isRecord(value) || !isText(value.code) || !isWholeCount(value.number)) {
    throw configError('the option "pickupDispatch" must be MÖVE\'s place of dispatch for pickups, such as {"code": "L", "number": 1}.');
  }
  return { code: value.code.trim(), number: value.number };
};

const readDefaultStoreKey = (value: unknown): number | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw configError('the option "defaultStoreKey" must be the MÖVE store key, a positive integer.');
  }
  return value;
};

/** Features that ask MÖVE about a store: stock is read from it, cards are issued at it, and a selection without a store falls back to it. */
const NEEDS_DEFAULT_STORE: readonly AmetrasFeature[] = ['stock', 'customerCard', 'selectionOrders'];

const read = (raw: unknown): AmetrasConfig => {
  if (!raw || typeof raw !== 'object') throw configError('the runtime config "ametras" is missing; is the module installed?');
  const options = raw as Record<string, unknown>;

  const { transport, timeoutMs, currency, companyId, dialogName } = options;
  if (transport !== 'live' && transport !== 'fixtures') throw configError(`the option "transport" must be "live" or "fixtures".`);
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw configError('the option "timeoutMs" must be a positive number of milliseconds.');
  }
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency))
    throw configError('the option "currency" must be an ISO 4217 code such as "EUR".');
  if (companyId !== undefined && (typeof companyId !== 'number' || !Number.isSafeInteger(companyId) || companyId <= 0)) {
    throw configError('the option "companyId" must be a positive integer.');
  }
  if (typeof dialogName !== 'string' || !dialogName) throw configError('the option "dialogName" must be set.');

  const endpoint = typeof options.endpoint === 'string' ? options.endpoint : '';
  const userName = typeof options.userName === 'string' ? options.userName : '';
  assertLiveConnection({ appName: APP_NAME, transport, endpoint, companyId, userName, isBuilderPrepare: false });

  let gatewayHeaders: Record<string, string> | undefined;
  try {
    gatewayHeaders = parseGatewayHeaders(options.gatewayHeaders);
  } catch (error) {
    throw configError((error as Error).message);
  }

  const features = readFeatures(copyOf(options.features));
  const defaultStoreKey = readDefaultStoreKey(options.defaultStoreKey);
  const needingStore = NEEDS_DEFAULT_STORE.filter((feature) => features?.[feature] !== false);
  if (defaultStoreKey === undefined && needingStore.length) {
    throw configError(
      `the option "defaultStoreKey" must be set while ${needingStore.join(', ')} ${needingStore.length === 1 ? 'is' : 'are'} on; set it or switch ${needingStore.length === 1 ? 'that feature' : 'those features'} off.`
    );
  }

  return deepFreeze({
    endpoint,
    companyId: companyId ?? 0,
    dialogName,
    userName,
    defaultStoreKey,
    currency,
    amountsWithDecimalPoint: options.amountsWithDecimalPoint === true,
    gatewayHeaders,
    features,
    mandatoryFields: readMandatoryFields(copyOf(options.mandatoryFields)),
    codeMappings: readCodeMappings(copyOf(options.codeMappings)),
    stores: readStores(copyOf(options.stores)),
    orderBlockCodes: readOrderBlockCodes(copyOf(options.orderBlockCodes)),
    outstandingSign: readOutstandingSign(options.outstandingSign),
    scheduling: readScheduling(copyOf(options.scheduling)),
    customerCard: readCustomerCard(copyOf(options.customerCard)),
    appointments: readAppointments(copyOf(options.appointments)),
    addressLookup: readAddressLookup(copyOf(options.addressLookup)),
    newsletter: readNewsletter(copyOf(options.newsletter)),
    shippingCostArticles: readTextMap(
      copyOf(options.shippingCostArticles),
      'shippingCostArticles',
      { key: 'shipping method', value: 'a MÖVE article id, such as "9999999-90"' },
      isArticleId
    ),
    shippingPriceCode: readText(
      options.shippingPriceCode,
      'shippingPriceCode',
      DEFAULT_SHIPPING_PRICE_CODE,
      'a MÖVE price code, such as "1"'
    ),
    priceCodeByShippingMethod: readTextMap(copyOf(options.priceCodeByShippingMethod), 'priceCodeByShippingMethod', {
      key: 'shipping method',
      value: 'a MÖVE price code, such as "3"',
    }),
    discountArticle:
      options.discountArticle === undefined || options.discountArticle === null || options.discountArticle === '' ?
        undefined
      : readArticle(options.discountArticle),
    paymentReferences: readPaymentReferences(copyOf(options.paymentReferences)),
    pickupDispatch: readPickupDispatch(copyOf(options.pickupDispatch)),
    typeOfInformation: readText(
      options.typeOfInformation,
      'typeOfInformation',
      DEFAULT_TYPE_OF_INFORMATION,
      'the type of information MÖVE records on a sales contract, such as "1"'
    ),
    transport,
    timeoutMs,
  });
};

const configs = new WeakMap<object, AmetrasConfig>();

/** Reads `useRuntimeConfig().ametras`; Nitro hands out the same object for the life of the process, so it is validated once. */
export const ametrasConfig = (raw: unknown): AmetrasConfig => {
  if (!raw || typeof raw !== 'object') return read(raw);
  let config = configs.get(raw);
  if (!config) {
    config = read(raw);
    configs.set(raw, config);
  }
  return config;
};

/** The store MÖVE reads stock from and books a new customer card to; set whenever a feature that needs it is on. */
export const defaultStoreKeyOf = (config: AmetrasConfig): number => {
  if (config.defaultStoreKey === undefined) {
    throw configError('the option "defaultStoreKey" must be set to read stock from MÖVE and to issue customer cards.');
  }
  return config.defaultStoreKey;
};

/**
 * Features off until the retailer switches them on. The newsletter is one: an installed connector would otherwise become
 * the project's newsletter provider unasked, letting any guest set MÖVE's marketing flag on a customer's address.
 */
const OFF_BY_DEFAULT: ReadonlySet<AmetrasFeature> = new Set(['newsletter']);

export const isEnabled = (config: AmetrasConfig, feature: AmetrasFeature): boolean => {
  const flag: unknown = config.features?.[feature];
  return OFF_BY_DEFAULT.has(feature) ? flag === true : flag !== false;
};
