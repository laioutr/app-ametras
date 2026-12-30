import { type Article, articleOf } from './article';
import { grossOf, unitPrices } from './grossAmounts';
import { Unsendable } from './unsendable';
import type { Order, OrderAddress } from '../checkoutr/client';
import type { InputOf } from '../moeve/operations';
import type { OrderCodes } from './orderCodes';
import { fixedText, moeveTextOf } from '../moeve/text';
import { moeveTimeOf, moeveWeekOf } from '../moeve/time';

/** An order as MÖVE takes it, without the numbers MÖVE gives on the way. */
export interface SalesContract {
  customer: InputOf<'createCustomer'>;
  head: InputOf<'createSalesContractHeadExt01002'>;
  /** Only where the goods go to another address than the invoice. */
  deliveryAddress?: InputOf<'createAddressOfDelivery'>;
  positions: InputOf<'createSalesContractPositionExt01'>[];
  payment: InputOf<'setMeansOfPayment'>;
}

/** Two of a line's positions differ by a cent at most, so a line leaves room for ten. */
const POSITIONS_PER_LINE = 10;
/** The longest reference of a payment MÖVE stores. A cut one would find nothing at the provider. */
const PAYMENT_REFERENCE = 25;

/** The text as MÖVE stores it. What it would cut or lose keeps the order back; the message names no value. */
function fitting(what: string, text: string | undefined, max: number): string | undefined {
  if (!text?.trim()) return undefined;
  const held = moeveTextOf(text.trim());
  if (held === undefined) throw new Unsendable(`${what} holds a letter MÖVE cannot store`);
  if (held.length > max) throw new Unsendable(`${what} is longer than the ${max} characters MÖVE stores`);
  return held;
}

/** Text MÖVE must keep as it is: changed, it would name something else. */
function exact(what: string, text: string, max = Infinity): string {
  if (moeveTextOf(text) !== text) throw new Unsendable(`${what} holds a letter MÖVE cannot store`);
  return fitting(what, text, max) ?? '';
}

const isSamePlace = (one: OrderAddress, other: OrderAddress) =>
  (['firstName', 'lastName', 'company', 'address1', 'address2', 'postalCode', 'city', 'country'] as const).every(
    (field) => (one[field] ?? '') === (other[field] ?? '')
  );

function placeOf(whose: string, address: OrderAddress, codes: OrderCodes) {
  const countryCode = codes.countries.get(address.country);
  if (!countryCode) throw new Unsendable(`the setting Countries has no code for ${address.country}`);
  const surname = fitting(`the last name of the ${whose}`, address.lastName, 30);
  const street = fitting(`the street of the ${whose}`, address.address1, 30);
  if (!surname || !street) throw new Unsendable(`the ${whose} is not complete`);
  return {
    additional: fitting(`the company and addition of the ${whose}`, [address.company, address.address2].filter(Boolean).join(', '), 30),
    prename: fitting(`the first name of the ${whose}`, address.firstName, 30),
    surname,
    common: {
      countryCode,
      nameOfPlace: fitting(`the city of the ${whose}`, address.city, 30),
      postCode: fitting(`the postcode of the ${whose}`, address.postalCode, 7),
      salutationCode: codes.salutation,
      street,
    },
  };
}

/** An order as MÖVE takes it, or an `Unsendable` that says why not. */
export function salesContractOf(order: Order, codes: OrderCodes, now: Date): SalesContract {
  const { currency, pricesIncludeTax } = order;
  if (order.email === undefined) throw new Unsendable("the buyer's data was erased");
  if (currency !== codes.currency) throw new Unsendable(`it is in ${currency}, and MÖVE trades in ${codes.currency}`);
  if (order.lines.some(({ fulfilled }) => fulfilled > 0)) throw new Unsendable('a part of it was shipped already');
  if (order.lines.length > 900) throw new Unsendable('it has more lines than positions can be numbered for');

  const groups = order.shipping?.groups ?? [];
  const [group] = groups;
  if (!group) throw new Unsendable('it says no shipping method');
  if (groups.some(({ method, deliveryAddress }) => deliveryAddress || method.id !== group.method.id)) {
    throw new Unsendable('it goes to several addresses or by several shipping methods');
  }
  const deliveryCode = codes.deliveries.get(group.method.id);
  if (!deliveryCode) throw new Unsendable(`the setting Shipping methods has no code for ${group.method.id}`);
  const method = order.paymentMethod?.method;
  const meansOfPayment = method && codes.payments.get(method);
  if (!meansOfPayment) throw new Unsendable(`the setting Payment methods has no code for ${method ?? 'an order without a payment method'}`);

  const amount = (cents: number) => (codes.decimalPoint ? (cents / 100).toFixed(2) : String(cents));
  const positionOf = (
    positionNumber: number,
    { itemNumber, itemVersion }: Article,
    { quantity, price }: { quantity: number; price: number },
    own: { priceCode: string; planningCode?: string; code1?: string }
  ) => ({
    code1: own.code1,
    deliveryDateOfContractOfSale: 0,
    itemNumber,
    itemVersion,
    numberOfSupplyOrder: 0,
    placeOfDebitNumber: 0,
    planningCode: own.planningCode,
    positionNumber,
    positionsSequenceNumber: 0,
    priceCode: own.priceCode,
    // A quantity has two decimals, written the way amounts are.
    quantity: amount(quantity * 100),
    storeKey: codes.store,
    typeOfDeliveryKey: codes.deliveryKey,
    unitPrice: amount(price),
  });

  let total = 0;
  let placed = 0;
  let cancelled = 0;
  const positions: SalesContract['positions'] = [];
  for (const [at, line] of order.lines.entries()) {
    if (!line.taxes) throw new Unsendable('a line does not say its tax');
    const whole = grossOf(line.valueAfterDiscounts ?? line.lineValue, line.taxes, pricesIncludeTax);
    // The part of the cancelled units is what Checkoutr gave back for them.
    const givenBack = Math.floor((whole * line.cancelled) / line.quantity);
    const gross = whole - givenBack;
    placed += whole;
    cancelled += givenBack;
    const units = line.quantity - line.cancelled;
    if (units <= 0) continue;
    const article = articleOf(line.sku ?? '');
    if (!article) throw new Unsendable(`the SKU of ${line.sku ?? line.variantId} is no article of MÖVE, such as 0001234-01`);
    total += gross;
    for (const [part, priced] of unitPrices(gross, units).entries()) {
      positions.push(positionOf((at + 1) * POSITIONS_PER_LINE + part, article, priced, codes));
    }
  }
  const shippingCost = groups.reduce((sum, { cost, charged, taxes }) => {
    const value = charged ?? cost;
    if (!value || !taxes) throw new Unsendable('its shipping does not say what it cost');
    return sum + grossOf(value, taxes, pricesIncludeTax);
  }, 0);
  if (shippingCost > 0) {
    if (!codes.shipping) throw new Unsendable('it has shipping costs, and the setting Shipping article is empty');
    const { article, priceCode } = codes.shipping;
    const last = (order.lines.length + 1) * POSITIONS_PER_LINE;
    positions.push(positionOf(last, article, { quantity: 1, price: shippingCost }, { priceCode }));
  }
  total += shippingCost;
  // Better held back than booked with another sum than the buyer paid.
  if (placed + shippingCost !== order.totals.total.amount) {
    throw new Unsendable('its lines and shipping do not add up to its total');
  }

  const captured = (order.payments ?? []).reduce((sum, payment) => sum + payment.captured.amount, 0);
  // MÖVE would book it as paid, and nothing tells Checkoutr of the shipment yet that takes the money.
  if (order.captureTiming === 'atShipment' && captured < total) {
    throw new Unsendable('its payment is only taken at shipment, which this app does not report yet');
  }
  const refunded = (order.refunds ?? []).reduce((sum, { state, amount }) => (state === 'failed' ? sum : sum + amount.amount), 0);
  if (refunded > cancelled) throw new Unsendable('more was given back than its cancelled units');

  const email = exact('the email address', order.email);
  const orderNumber = exact('its number', order.number, 35);
  const invoice = placeOf('invoice address', order.billingAddress, codes);
  const placedAt = moeveTimeOf(new Date(order.placedAt));
  const reference = order.payments?.length === 1 ? order.payments[0]!.providerReference : null;

  const contract: SalesContract = {
    customer: {
      customer: {
        ...invoice.common,
        additionalNameOfCustomer: invoice.additional,
        dateOfBirth: 0,
        EMail: email,
        prenameOfCustomer: invoice.prename,
        surnameOfCustomer: invoice.surname,
      },
      // Marks a guest.
      dummy: fixedText(41, [{ from: 41, text: 'J' }]),
      storeKey: codes.store,
    },
    head: {
      ...invoice.common,
      additionalNameOfInvoice: invoice.additional,
      beginningDate: 0,
      categoryOfPersons: 0,
      customerCardNumber: 0,
      dateOfBirth: 0,
      dateOfSalesContract: placedAt.date,
      deliveryCode,
      deliveryDate: moeveWeekOf(now),
      emailAddress: email,
      endDate: 0,
      invoiceAmount: amount(total),
      languageKey: 0,
      numberOfPlaceOfDispatch: 0,
      numberOfPreviousSalesContract: 0,
      numberOfSalesContract: 0,
      prenameOfInvoice: invoice.prename,
      storeKey: codes.store,
      surnameOfInvoice: invoice.surname,
      timeOfSalesContract: placedAt.time,
      typeOfInformation: codes.informationType,
      typeOfPreviousSalesContract: 0,
      typeOfSalesContract: 0,
      venderNumber: 0,
    },
    positions,
    payment: {
      amount: amount(total),
      dummy: fixedText(179, [{ from: 55, text: orderNumber }]),
      meansOfPayment,
      storeKey: codes.store,
      ...(reference &&
        reference.length <= PAYMENT_REFERENCE && { additionalInformation: exact('its payment', reference, PAYMENT_REFERENCE) }),
    },
  };
  if (isSamePlace(order.billingAddress, order.shippingAddress)) return contract;
  const delivery = placeOf('delivery address', order.shippingAddress, codes);
  return {
    ...contract,
    deliveryAddress: {
      ...delivery.common,
      additionalNameOfDelivery: delivery.additional,
      emailAddress: email,
      prenameOfDelivery: delivery.prename,
      storeKey: codes.store,
      surnameOfDelivery: delivery.surname,
    },
  };
}

/** An amount in its smallest unit, or NaN where it is not written the way MÖVE counts. */
const digitsOf = (amount = '', { decimalPoint }: OrderCodes) =>
  (decimalPoint ? /^-?\d+\.\d{2}$/ : /^-?\d+$/).test(amount) ? Number(amount.replace('.', '')) : Number.NaN;

/** That a contract a project changed can be written whole, and still adds up. */
export function checkContract({ head, positions, payment }: SalesContract, codes: OrderCodes) {
  if (positions.length === 0) throw new Unsendable("the project's own mapping left no position");
  const wrong = positions.some((position) =>
    Object.values(position).some((value) => typeof value === 'number' && !Number.isSafeInteger(value))
  );
  if (wrong) throw new Unsendable("the project's own mapping made a number that is not whole");
  // A quantity has two decimals.
  const sum = positions.reduce(
    (total, { quantity, unitPrice }) => total + (digitsOf(quantity, codes) * digitsOf(unitPrice, codes)) / 100,
    0
  );
  if (sum !== digitsOf(head.invoiceAmount, codes) || sum !== digitsOf(payment.amount, codes)) {
    throw new Unsendable('its positions do not add up to its invoice and its payment');
  }
}
