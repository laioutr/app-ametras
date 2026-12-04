import { checkLength, dateToMoeve, encodeFixed, MOEVE_TIME_ZONE, moeveDateAt, moneyToMoeve, quantityToMoeve, toMoeveText } from './codec';
import { AmetrasError, AmetrasValidationError } from './errors';
import { HandoverOrder as HandoverOrderSchema, HandoverState as HandoverStateSchema } from './handover-schema';
import { createCustomerDummy, setMeansOfPaymentDummy } from './layouts';
import type { MoeveCallOptions, MoeveClient } from './client';
import type {
  InputCreateAddressOfDelivery,
  InputCreateCustomer,
  InputCreateSalesContractHeadExt01002,
  InputCreateSalesContractPositionCatalog002,
  InputCreateSalesContractPositionExt01,
  InputSetMeansOfPayment,
} from './generated/types';
import type { HandoverItem, HandoverOrder, HandoverSettings, HandoverState, HandoverStore, ParsedHandoverOrder } from './handover-schema';
import type { CouponLine } from '../lib/coupon';
import type { Money } from '@laioutr-core/core-types/common';
import { issueCoupon } from '../lib/coupon';
import { addWorkingDays } from '../lib/stock';
import { parseVariantId } from '../lib/variant-id';

/** The numbers MÖVE assigns along the way, which every later input refers to. */
export interface ContractRef {
  numberOfCustomer: number;
  numberOfSalesContract: number;
  typeOfSalesContract: number;
}

export type PlannedPosition = { positionNumber: number; variantId: string } & (
  | { operation: 'createSalesContractPositionExt01'; input: (ref: ContractRef) => InputCreateSalesContractPositionExt01 }
  | { operation: 'createSalesContractPositionCatalog002'; input: (ref: ContractRef) => InputCreateSalesContractPositionCatalog002 }
);

/** Every MÖVE input of one order, built and checked before the first call. */
export interface HandoverPlan {
  externalOrderNumber: string;
  /** Set for a known customer; otherwise `customer` creates one. */
  customerNumber?: number;
  customer?: InputCreateCustomer;
  head: (ref: Pick<ContractRef, 'numberOfCustomer'>) => InputCreateSalesContractHeadExt01002;
  deliveryAddress?: (ref: ContractRef) => InputCreateAddressOfDelivery;
  positions: PlannedPosition[];
  payment: (ref: ContractRef) => InputSetMeansOfPayment;
  coupons: Omit<CouponLine, 'customerNumber'>[];
}

// What MÖVE's fields hold; a longer value would be cut short in the ERP, so it is refused instead.
const NAME_LENGTH = 30;
const STREET_LENGTH = 30;
const PLACE_LENGTH = 30;
const POSTCODE_LENGTH = 7;
const TITLE_LENGTH = 15;
const PHONE_LENGTH = 20;
const NOTICE_LENGTH = 30;
const COUNTRY_LENGTH = 3;
const PAYMENT_REFERENCE_LENGTH = 25;

const QUANTITY_DECIMALS = 2;

/** MÖVE's session loop id that closes the positions of a sales contract. */
const LAST_POSITION = '*LAST';

/**
 * Stock debit failed (7030) and article missing or unavailable (7013). The other positions are still tried, so one
 * error names every refused position, but the order stops before the means of payment.
 */
export const POSITION_FAILURE_CODES: ReadonlySet<number> = new Set([7030, 7013]);

const DAY_MS = 86_400_000;

const isoWeekOf = (date: Date): { year: number; week: number } => {
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  // The Thursday of the week decides its year, so a week spanning New Year belongs to the year holding most of it.
  const thursday = new Date(day + (3 - ((date.getUTCDay() + 6) % 7)) * DAY_MS);
  const year = thursday.getUTCFullYear();
  return { year, week: 1 + Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS / 7) };
};

/** MÖVE's delivery week `YYYY00WW` (ISO week-year and week): today plus the largest lead time in working days. */
export const deliveryWeekOf = (today: Date, leadTimeDays: readonly number[]): number => {
  const days = Math.max(0, ...leadTimeDays);
  const { year, week } = isoWeekOf(days > 0 ? addWorkingDays(today, days) : today);
  return year * 10_000 + week;
};

/** The provider's reference as the retailer wants it in MÖVE: its last characters, behind a prefix. */
export const paymentReferenceOf = (
  reference: string | undefined,
  rule: { readonly prefix?: string; readonly lastChars?: number } | undefined
): string | undefined => {
  const text = reference?.trim();
  if (!text) return undefined;
  return `${rule?.prefix ?? ''}${rule?.lastChars ? text.slice(-rule.lastChars) : text}`;
};

const refuse = (field: string, message: string) => new AmetrasValidationError(field, `${field} ${message}`);

const parseOrder = (input: unknown): ParsedHandoverOrder => {
  const parsed = HandoverOrderSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  const keys = issue.code === 'unrecognized_keys' ? [issue.keys[0]!] : [];
  const field = [...issue.path, ...keys].map(String).join('.') || 'order';
  throw refuse(field, issue.code === 'unrecognized_keys' ? 'is not a field of a handover order' : issue.message);
};

const questionMarksIn = (text: string) => text.split('?').length - 1;

/** Text in MÖVE's character set; a character it would write as `?` is refused rather than lost. */
const moeveTextOf = (field: string, value: string): string => {
  const text = toMoeveText(value);
  if (questionMarksIn(text) > questionMarksIn(value)) throw refuse(field, 'holds characters MÖVE cannot store');
  return text;
};

/** Text in MÖVE's character set, within its length; empty text is left out. */
const textOf = (field: string, value: string | undefined, max: number): string | undefined => {
  const text = value === undefined ? '' : moeveTextOf(field, value.trim());
  if (!text) return undefined;
  checkLength(field, text, max);
  return text;
};

/** Text MÖVE must store exactly as given, since a changed character would make it someone else's. */
const exactTextOf = (field: string, value: string): string => {
  if (toMoeveText(value) !== value) throw refuse(field, 'holds characters MÖVE cannot store');
  return value;
};

const codeOf = (map: Readonly<Record<string, string>> | undefined, mapName: string, key: string, field: string): string => {
  if (!map || !Object.hasOwn(map, key)) throw refuse(field, `"${key}" has no MÖVE code in codeMappings.${mapName}`);
  return map[key]!;
};

const numericCodeOf = (map: Readonly<Record<string, string>> | undefined, mapName: string, key: string, field: string): number => {
  const code = codeOf(map, mapName, key, field).trim();
  if (!/^\d+$/.test(code)) throw refuse(field, `maps to "${code}" in codeMappings.${mapName}, which MÖVE takes only as a number`);
  return Number(code);
};

const articleOf = (field: string, variantId: string) => {
  const article = parseVariantId(variantId);
  if (!article) throw refuse(field, `"${variantId}" is not a MÖVE article id (NNNNNNN-NN)`);
  return article;
};

const amountOf = (field: string, money: Money, settings: HandoverSettings): string => {
  if (money.currency !== settings.currency) throw refuse(field, `is in ${money.currency}, MÖVE trades in ${settings.currency}`);
  return moneyToMoeve(money, settings);
};

const isoDateOf = (field: string, iso: string): number => {
  try {
    return dateToMoeve(iso);
  } catch {
    throw refuse(field, `"${iso}" is not a real date`);
  }
};

const wallClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: MOEVE_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** MÖVE records the order's date and time as wall-clock values in its own time zone. */
const placedAtOf = (iso: string) => {
  const instant = new Date(iso);
  const part = (type: Intl.DateTimeFormatPartTypes) => wallClock.formatToParts(instant).find((each) => each.type === type)?.value ?? '00';
  return {
    dateOfSalesContract: dateToMoeve(moeveDateAt(instant)),
    timeOfSalesContract: Number(`${part('hour')}${part('minute')}${part('second')}`),
  };
};

const addressOf = (
  field: string,
  address: ParsedHandoverOrder['billingAddress'] | NonNullable<ParsedHandoverOrder['deliveryAddress']>,
  settings: HandoverSettings
) => ({
  salutationCode: numericCodeOf(settings.codeMappings?.salutation, 'salutation', address.salutation, `${field}.salutation`),
  title: textOf(`${field}.title`, address.title, TITLE_LENGTH),
  prename: textOf(`${field}.firstName`, address.firstName, NAME_LENGTH),
  surname: textOf(`${field}.lastName`, address.lastName, NAME_LENGTH),
  additionalName: textOf(`${field}.company`, address.company, NAME_LENGTH),
  street: textOf(`${field}.street`, address.street, STREET_LENGTH),
  postCode: textOf(`${field}.postalCode`, address.postalCode, POSTCODE_LENGTH),
  nameOfPlace: textOf(`${field}.city`, address.city, PLACE_LENGTH),
  countryCode: textOf(
    `${field}.countryCode`,
    codeOf(settings.codeMappings?.country, 'country', address.countryCode, `${field}.countryCode`),
    COUNTRY_LENGTH
  ),
  privatePhone: textOf(`${field}.phone`, address.phone, PHONE_LENGTH),
});

const pickupDispatchOf = (order: ParsedHandoverOrder, settings: HandoverSettings) => {
  if (order.pickupLocationId === undefined) return { codeOfPlaceOfDispatch: undefined, numberOfPlaceOfDispatch: 0 };
  const store = settings.stores?.find((each) => String(each.key) === order.pickupLocationId);
  if (!store) throw refuse('pickupLocationId', `"${order.pickupLocationId}" is not the key of a configured store`);
  return {
    codeOfPlaceOfDispatch: store.dispatchCode ?? settings.pickupDispatch.code,
    numberOfPlaceOfDispatch: store.dispatchNumber ?? settings.pickupDispatch.number,
  };
};

const positionsOf = (order: ParsedHandoverOrder, settings: HandoverSettings): PlannedPosition[] => {
  const { storeKey, shipping } = order;
  const typeOfDeliveryKey = numericCodeOf(
    settings.codeMappings?.typeOfDeliveryKey,
    'typeOfDeliveryKey',
    order.typeOfDeliveryKey,
    'typeOfDeliveryKey'
  );
  const byMethod = settings.priceCodeByShippingMethod;
  const priceCode =
    byMethod && Object.hasOwn(byMethod, shipping.method) ? byMethod[shipping.method] : settings.codeMappings?.position?.priceCode;
  if (!priceCode) {
    throw refuse(
      'codeMappings.position.priceCode',
      `is not set and priceCodeByShippingMethod names no price code for "${shipping.method}", so no position can be priced`
    );
  }
  const { planningCode, code1 } = settings.codeMappings?.position ?? {};

  const contract = (ref: ContractRef) => ({
    storeKey,
    numberOfCustomer: ref.numberOfCustomer,
    numberOfSalesContract: ref.numberOfSalesContract,
    typeOfSalesContract: ref.typeOfSalesContract,
    typeOfDeliveryKey,
  });

  const ext01 = (
    positionNumber: number,
    variantId: string,
    field: string,
    line: { quantity: number; price: Money; priceCode: string; planningCode?: string; code1?: string }
  ): PlannedPosition => {
    const { itemNumber, itemVersion } = articleOf(field, variantId);
    const quantity = quantityToMoeve(line.quantity, QUANTITY_DECIMALS, settings);
    const unitPrice = amountOf(`${field.replace(/\.variantId$/, '')}.price`, line.price, settings);
    return {
      positionNumber,
      variantId,
      operation: 'createSalesContractPositionExt01',
      input: (ref) => ({
        ...contract(ref),
        itemNumber,
        itemVersion,
        positionNumber,
        quantity,
        unitPrice,
        priceCode: line.priceCode,
        planningCode: line.planningCode,
        code1: line.code1,
        deliveryDateOfContractOfSale: 0,
        numberOfSupplyOrder: 0,
        placeOfDebitNumber: 0,
        positionsSequenceNumber: 0,
      }),
    };
  };

  const itemPosition = (item: HandoverItem, index: number): PlannedPosition => {
    const positionNumber = (index + 1) * 10;
    const at = `items.${index}`;
    const lineCodes = { priceCode, planningCode, code1 };
    switch (item.kind) {
      case 'listed':
        return ext01(positionNumber, item.variantId, `${at}.variantId`, { ...lineCodes, quantity: item.quantity, price: item.price });
      case 'voucher':
        if (item.price.amount <= 0) throw refuse(`${at}.price`, 'must be above 0 for a sold voucher');
        return ext01(positionNumber, item.variantId, `${at}.variantId`, { ...lineCodes, quantity: 1, price: item.price });
      case 'discount': {
        if (!settings.discountArticle)
          throw refuse(at, 'is a promotion or credit line, and discountArticle names no article to book it as');
        if (item.amount.amount >= 0) throw refuse(`${at}.amount`, 'must be below 0 for a promotion or credit line');
        return ext01(positionNumber, settings.discountArticle, 'discountArticle', { ...lineCodes, quantity: 1, price: item.amount });
      }
      default: {
        const { itemNumber, itemVersion } = articleOf(`${at}.variantId`, item.variantId);
        const descriptions = Object.fromEntries(
          item.titles.map((title, line) => [`itemDescription${line + 1}`, moeveTextOf(`${at}.titles.${line}`, title.trim())])
        );
        const quantity = quantityToMoeve(item.quantity, QUANTITY_DECIMALS, settings);
        const unitPrice = amountOf(`${at}.price`, item.price, settings);
        return {
          positionNumber,
          variantId: item.variantId,
          operation: 'createSalesContractPositionCatalog002',
          input: (ref) => ({
            ...contract(ref),
            itemNumber,
            itemVersion,
            positionNumber,
            priceCode,
            inputCreateSalesContractPositionCatalogStruct002: [
              { ...descriptions, positionsSequenceNumber: 1, typeOfDiscount: 0, quantity, unitPrice },
            ],
          }),
        };
      }
    }
  };

  const positions = order.items.map(itemPosition);

  const costs = shipping.costs;
  if (costs) amountOf('shipping.costs', costs, settings);
  if (costs && costs.amount < 0) throw refuse('shipping.costs', 'must not be below 0');
  if (costs && costs.amount > 0) {
    const articles = settings.shippingCostArticles;
    if (!articles || !Object.hasOwn(articles, shipping.method)) {
      throw refuse('shipping.method', `"${shipping.method}" has shipping costs and no article in shippingCostArticles`);
    }
    positions.push(
      ext01((order.items.length + 1) * 10, articles[shipping.method]!, `shippingCostArticles.${shipping.method}`, {
        quantity: 1,
        price: costs,
        priceCode: settings.shippingPriceCode,
      })
    );
  }
  return positions;
};

const widthOf = (name: (typeof setMeansOfPaymentDummy)[number]['name']) => {
  const field = setMeansOfPaymentDummy.find((each) => each.name === name)!;
  return field.to - field.from + 1;
};

const MAX_DEPOSIT_CENTS = 10 ** widthOf('agreedDeposit') - 1;

const paymentOf = (order: ParsedHandoverOrder, settings: HandoverSettings): ((ref: ContractRef) => InputSetMeansOfPayment) => {
  const { payment } = order;
  const meansOfPayment = codeOf(settings.codeMappings?.meansOfPayment, 'meansOfPayment', payment.meansOfPayment, 'payment.meansOfPayment');
  const amount = amountOf('payment.amount', payment.amount, settings);
  const rules = settings.paymentReferences ?? {};
  const rule = Object.hasOwn(rules, payment.meansOfPayment) ? rules[payment.meansOfPayment] : undefined;
  // The reference finds the payment at the provider, so a substituted character would point at nothing.
  if (payment.transactionReference) exactTextOf('payment.transactionReference', payment.transactionReference.trim());
  if (rule?.prefix) exactTextOf(`paymentReferences.${payment.meansOfPayment}.prefix`, rule.prefix);
  const reference = paymentReferenceOf(payment.transactionReference, rule);
  // `lastChars` is how a retailer shortens a long reference; a cut made here would point at no payment.
  if (reference) checkLength('payment.transactionReference', reference, PAYMENT_REFERENCE_LENGTH);

  const dummy: Record<string, string | number> = { externalOrderNumber: order.externalOrderNumber };
  if (payment.deposit) {
    const { amount: deposit, date } = payment.deposit;
    // The Dummy's deposit field holds digits only, and MÖVE documents no unit for it once amounts carry a decimal point.
    if (settings.amountsWithDecimalPoint) {
      throw refuse(
        'payment.deposit.amount',
        'cannot be written while amountsWithDecimalPoint is on, as the deposit field holds digits only'
      );
    }
    amountOf('payment.deposit.amount', deposit, settings);
    if (deposit.amount <= 0 || deposit.amount > MAX_DEPOSIT_CENTS) {
      throw refuse('payment.deposit.amount', `must be between 1 and ${MAX_DEPOSIT_CENTS} cents`);
    }
    dummy.agreedDeposit = deposit.amount;
    dummy.depositDate = isoDateOf('payment.deposit.date', date);
  }
  if (payment.klarna) {
    const reservation = exactTextOf('payment.klarna.reservation', payment.klarna.reservation);
    checkLength('payment.klarna.reservation', reservation, widthOf('klarnaReservation'));
    dummy.klarnaReservation = reservation;
    const term = textOf('payment.klarna.paymentTerm', payment.klarna.paymentTerm, widthOf('klarnaPaymentTerm'));
    if (term) dummy.klarnaPaymentTerm = term;
  }
  const encoded = encodeFixed(setMeansOfPaymentDummy, dummy);

  return (ref) => ({
    storeKey: order.storeKey,
    numberOfCustomer: ref.numberOfCustomer,
    numberOfSalesContract: ref.numberOfSalesContract,
    meansOfPayment,
    amount,
    additionalInformation: reference,
    dummy: encoded,
  });
};

/** The total must be what the lines and shipping come to, and the payment what is due now, or MÖVE books a wrong sum. */
const reconcile = (order: ParsedHandoverOrder) => {
  if (order.total.amount < 0) throw refuse('total', 'must not be below 0');
  if (order.payment.amount.amount < 0) throw refuse('payment.amount', 'must not be below 0');
  const sum = order.items.reduce((cents, item) => {
    if (item.kind === 'discount') return cents + item.amount.amount;
    if (item.kind === 'voucher') return cents + item.price.amount;
    return cents + Math.round(item.quantity * item.price.amount);
  }, order.shipping.costs?.amount ?? 0);
  const total = order.total.amount;
  if (total !== sum) throw refuse('total', `is ${total} cents, and the items and shipping costs come to ${sum}`);

  const paid = order.payment.amount.amount;
  const deposit = order.payment.deposit?.amount.amount;
  if (deposit === undefined) {
    if (paid !== total) throw refuse('payment.amount', `is ${paid} cents and must equal the total of ${total} without a deposit`);
    return;
  }
  if (deposit > paid) throw refuse('payment.deposit.amount', `is ${deposit} cents, above the payment of ${paid}`);
  if (paid > total) throw refuse('payment.amount', `is ${paid} cents, above the total of ${total}`);
};

const valueAt = (value: unknown, path: string[]): unknown[] => {
  if (Array.isArray(value)) return value.flatMap((item) => valueAt(item, path));
  if (!path.length) return [value];
  if (typeof value !== 'object' || value === null) return [undefined];
  return valueAt((value as Record<string, unknown>)[path[0]!], path.slice(1));
};

// MÖVE writes 0 for an unset number, so a mandatory number of 0 is as missing as empty text.
const isMissing = (value: unknown) =>
  value === undefined || value === null || value === 0 || (typeof value === 'string' && value.trim() === '');

const assertMandatory = (operation: string, input: object, settings: HandoverSettings) => {
  const fields = settings.mandatoryFields?.[operation] ?? [];
  const missing = fields.filter((path) => valueAt(input, path.split('.')).some(isMissing));
  if (missing.length) {
    throw new AmetrasValidationError(
      `${operation}.${missing[0]}`,
      `${operation} must carry ${missing.join(', ')} for this retailer, and the order leaves ${missing.length === 1 ? 'it' : 'them'} empty`
    );
  }
};

const PLACEHOLDER: ContractRef = { numberOfCustomer: 1, numberOfSalesContract: 1, typeOfSalesContract: 1 };

/** Builds and checks every MÖVE input of the order, so a bad order fails before anything is written. */
export const planHandover = (input: unknown, settings: HandoverSettings, today: Date): HandoverPlan => {
  const order = parseOrder(input);
  const externalOrderNumber = exactTextOf('externalOrderNumber', order.externalOrderNumber);
  checkLength('externalOrderNumber', externalOrderNumber, widthOf('externalOrderNumber'));
  const email = exactTextOf('email', order.email);

  const billing = addressOf('billingAddress', order.billingAddress, settings);
  const additionalNotice = textOf('billingAddress.additionalLines', order.billingAddress.additionalLines?.join(' '), NOTICE_LENGTH);
  const placedAt = placedAtOf(order.placedAt);
  const deliveryDate = deliveryWeekOf(
    today,
    order.items.flatMap((item) => ('leadTimeDays' in item && item.leadTimeDays !== undefined ? [item.leadTimeDays] : []))
  );
  const deliveryCode = codeOf(settings.codeMappings?.deliveryCode, 'deliveryCode', order.deliveryCode, 'deliveryCode');
  const dispatch = pickupDispatchOf(order, settings);
  const invoiceAmount = amountOf('total', order.total, settings);
  // The schema types the card number xs:int; the request writer accepts digits for it, so all 17 reach MÖVE.
  const customerCardNumber = (order.customerCardNumber ?? 0) as unknown as number;

  const customer: InputCreateCustomer | undefined =
    order.customer.kind === 'new' ?
      {
        storeKey: order.storeKey,
        customer: {
          salutationCode: billing.salutationCode,
          title: billing.title,
          prenameOfCustomer: billing.prename,
          surnameOfCustomer: billing.surname,
          additionalNameOfCustomer: billing.additionalName,
          street: billing.street,
          postCode: billing.postCode,
          nameOfPlace: billing.nameOfPlace,
          countryCode: billing.countryCode,
          privatePhone: billing.privatePhone,
          EMail: email,
          dateOfBirth: order.customer.dateOfBirth === undefined ? 0 : isoDateOf('customer.dateOfBirth', order.customer.dateOfBirth),
        },
        dummy: encodeFixed(createCustomerDummy, { guest: order.customer.guest ? 'J' : 'N' }),
      }
    : undefined;

  const head = (ref: Pick<ContractRef, 'numberOfCustomer'>): InputCreateSalesContractHeadExt01002 => ({
    storeKey: order.storeKey,
    numberOfCustomer: ref.numberOfCustomer,
    ...placedAt,
    deliveryCode,
    deliveryDate,
    invoiceAmount,
    salutationCode: billing.salutationCode,
    title: billing.title,
    prenameOfInvoice: billing.prename,
    surnameOfInvoice: billing.surname,
    additionalNameOfInvoice: billing.additionalName,
    street: billing.street,
    postCode: billing.postCode,
    nameOfPlace: billing.nameOfPlace,
    countryCode: billing.countryCode,
    privatePhone: billing.privatePhone,
    emailAddress: email,
    additionalNotice,
    ...dispatch,
    typeOfInformation: settings.typeOfInformation,
    customerCardNumber,
    // The schema requires these numbers; MÖVE writes 0 where it has none, as it answers unset dates.
    beginningDate: 0,
    endDate: 0,
    categoryOfPersons: 0,
    dateOfBirth: customer?.customer?.dateOfBirth ?? 0,
    languageKey: 0,
    numberOfPreviousSalesContract: 0,
    typeOfPreviousSalesContract: 0,
    numberOfSalesContract: 0,
    typeOfSalesContract: 0,
    venderNumber: 0,
  });

  const delivery = order.deliveryAddress && addressOf('deliveryAddress', order.deliveryAddress, settings);
  const deliveryAddress =
    delivery &&
    ((ref: ContractRef): InputCreateAddressOfDelivery => ({
      storeKey: order.storeKey,
      numberOfSalesContract: ref.numberOfSalesContract,
      typeOfSalesContract: ref.typeOfSalesContract,
      salutationCode: delivery.salutationCode,
      title: delivery.title,
      prenameOfDelivery: delivery.prename,
      surnameOfDelivery: delivery.surname,
      additionalNameOfDelivery: delivery.additionalName,
      street: delivery.street,
      postCode: delivery.postCode,
      nameOfPlace: delivery.nameOfPlace,
      countryCode: delivery.countryCode,
      privatePhone: delivery.privatePhone,
      emailAddress: email,
    }));

  const positions = positionsOf(order, settings);
  const payment = paymentOf(order, settings);
  reconcile(order);
  const coupons = order.items.flatMap((item, index) => {
    if (item.kind !== 'voucher') return [];
    amountOf(`items.${index}.price`, item.price, settings);
    isoDateOf(`items.${index}.validUntil`, item.validUntil);
    return [
      {
        couponNumber: item.couponNumber,
        pin: item.pin,
        value: item.price,
        validUntil: item.validUntil,
        description: item.description === undefined ? undefined : moeveTextOf(`items.${index}.description`, item.description),
      },
    ];
  });

  if (customer) assertMandatory('createCustomer', customer, settings);
  assertMandatory('createSalesContractHeadExt01002', head(PLACEHOLDER), settings);
  if (deliveryAddress) assertMandatory('createAddressOfDelivery', deliveryAddress(PLACEHOLDER), settings);
  for (const position of positions) assertMandatory(position.operation, position.input(PLACEHOLDER), settings);
  assertMandatory('setMeansOfPayment', payment(PLACEHOLDER), settings);

  return {
    externalOrderNumber,
    ...(order.customer.kind === 'existing' ? { customerNumber: order.customer.customerNumber } : { customer }),
    head,
    ...(deliveryAddress ? { deliveryAddress } : {}),
    positions,
    payment,
    coupons,
  };
};

// Two branches alike, so each narrows the input to its own operation's type.
const createPosition = (moeve: MoeveClient, position: PlannedPosition, ref: ContractRef, opts: MoeveCallOptions) =>
  position.operation === 'createSalesContractPositionExt01' ?
    moeve.call(position.operation, position.input(ref), opts)
  : moeve.call(position.operation, position.input(ref), opts);

const positionFailureOf = (failures: { position: PlannedPosition; error: AmetrasError }[]): AmetrasError => {
  const [first] = failures;
  const summary = failures
    .map(({ position, error }) => `${position.positionNumber} (${position.variantId}, code ${error.code})`)
    .join(', ');
  return new AmetrasError(first!.position.operation, first!.error.code, [
    { code: first!.error.code, message: `MÖVE refused the positions ${summary}` },
    ...failures.flatMap(({ error }) => error.messages),
  ]);
};

const readState = async (store: HandoverStore, key: string): Promise<HandoverState | undefined> => {
  const raw = await store.get(key);
  if (raw === undefined) return undefined;
  const parsed = HandoverStateSchema.safeParse(raw);
  if (!parsed.success)
    throw refuse('handoverState', `stored for order ${key} is unreadable, so the handover cannot tell what MÖVE already has`);
  return parsed.data;
};

const contractOf = (state: HandoverState, key: string): ContractRef => {
  if (state.customerNumber === undefined || state.salesContractNumber === undefined || state.typeOfSalesContract === undefined) {
    throw refuse('handoverState', `stored for order ${key} is at ${state.step} without a customer and sales contract number`);
  }
  return {
    numberOfCustomer: state.customerNumber,
    numberOfSalesContract: state.salesContractNumber,
    typeOfSalesContract: state.typeOfSalesContract,
  };
};

const omit = <T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> => {
  const { [key]: _omitted, ...rest } = value;
  return rest;
};

const withoutMarker = (state: HandoverState): HandoverState => omit(omit(state, 'inFlight'), 'inFlightCouponIndex');

type InFlightStep = NonNullable<HandoverState['inFlight']>;

const IN_FLIGHT_OPERATIONS = {
  customer: 'createCustomer',
  head: 'createSalesContractHeadExt01002',
  deliveryAddress: 'createAddressOfDelivery',
  payment: 'setMeansOfPayment',
  coupons: 'createCoupon',
} as const satisfies Record<InFlightStep, string>;

const stableJsonOf = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableJsonOf).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).filter(([, each]) => each !== undefined);
    // Keys of one object are unique, so no two compare equal.
    entries.sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([name, each]) => `${JSON.stringify(name)}:${stableJsonOf(each)}`).join(',')}}`;
  }
  return JSON.stringify(value);
};

/** SHA-256 of the parsed order with its keys sorted, so the same order hashes alike however it was assembled. */
export const orderHashOf = async (order: HandoverOrder): Promise<string> => {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(stableJsonOf(parseOrder(order))));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

/** What a person records in the handover state once MÖVE turns out to hold the write. */
const RECORD_IN_STATE: Record<InFlightStep, string> = {
  customer: 'store its number as customerNumber and set step to head',
  head: 'store its number and type as salesContractNumber and typeOfSalesContract and set step to deliveryAddress, or positions without a delivery address',
  deliveryAddress: 'set step to positions',
  payment: 'set step to check',
  coupons: 'add the coupon number to issuedCoupons',
};

const inFlightErrorOf = (state: HandoverState, order: ParsedHandoverOrder): AmetrasError => {
  const operation = IN_FLIGHT_OPERATIONS[state.inFlight!];
  const vouchers = order.items.flatMap((item) => (item.kind === 'voucher' ? [item] : []));
  const coupon = state.inFlight === 'coupons' ? vouchers[state.inFlightCouponIndex ?? -1]?.couponNumber : undefined;
  const on = [
    state.salesContractNumber === undefined ? '' : ` on sales contract ${state.salesContractNumber}`,
    coupon === undefined ? '' : ` for coupon ${coupon}`,
  ].join('');
  return new AmetrasError(operation, 0, [
    {
      code: 0,
      message:
        `order ${order.externalOrderNumber} stopped while ${operation} was under way${on}. The record may already exist in MÖVE, ` +
        `so reconcile by hand: if MÖVE holds it, ${RECORD_IN_STATE[state.inFlight!]}, and remove inFlight and inFlightCouponIndex; ` +
        'if it does not, remove them only. Removing them without recording what MÖVE holds writes the record a second time',
    },
  ]);
};

/**
 * Writes a placed storefront order into MÖVE as a sales contract: the customer if new, the head, the delivery address,
 * the positions, the means of payment and the head check, then issues sold vouchers. MÖVE has no transaction, so the
 * state after each step goes to `store` under the external order number and a retry resumes where the last run
 * stopped; a completed order answers its sales contract number without calling MÖVE. A run that died during a write
 * MÖVE cannot detect a second time leaves that step marked, and the retry stops for a person to reconcile it.
 */
export const submitOrder = async (
  moeve: MoeveClient,
  order: HandoverOrder,
  store: HandoverStore,
  settings: HandoverSettings
): Promise<{ salesContractNumber: number; resumed: boolean }> => {
  const parsed = parseOrder(order);
  const key = parsed.externalOrderNumber;
  const orderHash = await orderHashOf(order);
  const stored = await readState(store, key);
  if (stored && stored.orderHash !== orderHash) {
    throw new AmetrasValidationError(
      'order',
      `order ${key} differs from the order its stored handover began with, so a retry would write a different order into the same sales contract`
    );
  }
  if (stored?.step === 'done') return { salesContractNumber: contractOf(stored, key).numberOfSalesContract, resumed: true };
  if (stored?.inFlight) throw inFlightErrorOf(stored, parsed);

  const plan = planHandover(order, settings, new Date(`${moeveDateAt(new Date())}T00:00:00Z`));
  let state: HandoverState =
    stored ??
    (plan.customerNumber === undefined ?
      { step: 'customer', orderHash }
    : { step: 'head', orderHash, customerNumber: plan.customerNumber });
  const save = async (next: HandoverState) => {
    state = next;
    await store.set(key, next);
  };
  const settle = (patch: Partial<HandoverState>) => save({ ...withoutMarker(state), ...patch });
  /** Marks the step before its write and keeps the mark unless MÖVE refused in an answer that could, and did not, carry output. */
  const write = async <T>(step: InFlightStep, call: () => Promise<T>, couponIndex?: number): Promise<T> => {
    await save({ ...state, inFlight: step, ...(couponIndex === undefined ? {} : { inFlightCouponIndex: couponIndex }) });
    try {
      return await call();
    } catch (error) {
      // A refusal shows MÖVE wrote nothing only when its response could carry output and carried none.
      if (error instanceof AmetrasError && error.hadOutput === false) await settle({});
      throw error;
    }
  };

  if (state.step === 'customer') {
    const created = (await write('customer', () => moeve.call('createCustomer', plan.customer!))).output[0]?.numberOfCustomer;
    if (!created)
      throw new AmetrasError('createCustomer', 0, [{ code: 0, message: 'MÖVE created the customer without a customer number' }]);
    await settle({ step: 'head', customerNumber: created });
  }

  if (state.step === 'head') {
    const numberOfCustomer = state.customerNumber;
    if (numberOfCustomer === undefined) throw refuse('handoverState', `stored for order ${key} is at head without a customer number`);
    const answer = (await write('head', () => moeve.call('createSalesContractHeadExt01002', plan.head({ numberOfCustomer })))).output[0];
    if (!answer?.numberOfSalesContract || answer.typeOfSalesContract === undefined) {
      // The head may exist in MÖVE all the same, so the error carries whatever number came back for whoever clears it up.
      throw new AmetrasError('createSalesContractHeadExt01002', 0, [
        {
          code: 0,
          message: `MÖVE answered the sales contract head of order ${key} without its number and type (number: ${answer?.numberOfSalesContract ?? 'none'})`,
        },
      ]);
    }
    await settle({
      step: plan.deliveryAddress ? 'deliveryAddress' : 'positions',
      salesContractNumber: answer.numberOfSalesContract,
      typeOfSalesContract: answer.typeOfSalesContract,
    });
  }

  const ref = contractOf(state, key);

  if (state.step === 'deliveryAddress') {
    const { deliveryAddress } = plan;
    if (deliveryAddress) {
      const success = (await write('deliveryAddress', () => moeve.call('createAddressOfDelivery', deliveryAddress(ref)))).output[0]
        ?.success;
      if (success?.trim().toUpperCase() === 'N') {
        await settle({});
        throw new AmetrasError('createAddressOfDelivery', 0, [{ code: 0, message: 'MÖVE answered the delivery address with Success N' }]);
      }
    }
    await settle({ step: 'positions' });
  }

  if (state.step === 'positions') {
    // Only a resumed run can meet positions MÖVE already holds, from a run that stopped part-way.
    const existing =
      stored?.step === 'positions' ?
        new Set(
          (
            await moeve.all('fetchTenPositionsOfSalesContract002', {
              numberOfCustomer: ref.numberOfCustomer,
              numberOfSalesContract: ref.numberOfSalesContract,
              typeOfSalesContract: ref.typeOfSalesContract,
            })
          ).map((row) => row.positionNumber)
        )
      : new Set<number>();
    const pending = plan.positions.filter((position) => !existing.has(position.positionNumber));
    const failures: { position: PlannedPosition; error: AmetrasError }[] = [];
    for (const [index, position] of pending.entries()) {
      try {
        await createPosition(moeve, position, ref, index === pending.length - 1 ? { loopId: LAST_POSITION } : {});
      } catch (error) {
        if (!(error instanceof AmetrasError) || !POSITION_FAILURE_CODES.has(error.code)) throw error;
        failures.push({ position, error });
      }
    }
    if (failures.length) {
      await settle({
        failedPositions: failures.map(({ position, error }) => ({
          positionNumber: position.positionNumber,
          variantId: position.variantId,
          code: error.code,
        })),
      });
      throw positionFailureOf(failures);
    }
    await save({ ...omit(withoutMarker(state), 'failedPositions'), step: 'payment' });
  }

  if (state.step === 'payment') {
    await write('payment', () => moeve.call('setMeansOfPayment', plan.payment(ref)));
    await settle({ step: 'check' });
  }

  if (state.step === 'check') {
    await moeve.call('checkSalesContractHead', {
      numberOfSalesContract: ref.numberOfSalesContract,
      typeOfSalesContract: ref.typeOfSalesContract,
    });
    await settle({ step: plan.coupons.length ? 'coupons' : 'done' });
  }

  if (state.step === 'coupons') {
    for (const [index, coupon] of plan.coupons.entries()) {
      const issued = state.issuedCoupons ?? [];
      if (issued.includes(coupon.couponNumber)) continue;
      await write(
        'coupons',
        () =>
          issueCoupon(
            moeve,
            { currency: settings.currency, amountsWithDecimalPoint: settings.amountsWithDecimalPoint },
            { ...coupon, customerNumber: ref.numberOfCustomer }
          ),
        index
      );
      await settle({ issuedCoupons: [...issued, coupon.couponNumber] });
    }
    await settle({ step: 'done' });
  }

  return { salesContractNumber: ref.numberOfSalesContract, resumed: stored !== undefined };
};
