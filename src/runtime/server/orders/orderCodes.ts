import { type Article, articleOf } from './article';
import { pairsIn } from './pairs';
import type { AmetrasSettings } from '../settings';
import { currencyOf } from '../settings';

/** How this retailer's MÖVE calls what an order holds. */
export interface OrderCodes {
  store: number;
  currency: string;
  decimalPoint: boolean;
  countries: ReadonlyMap<string, string>;
  payments: ReadonlyMap<string, string>;
  deliveries: ReadonlyMap<string, string>;
  salutation: number;
  deliveryKey: number;
  priceCode: string;
  planningCode?: string;
  code1?: string;
  shipping?: { article: Article; priceCode: string };
  informationType: string;
}

/** MÖVE's codes for goods the buyer collects, which need a place of dispatch this app does not know. */
const COLLECTED = ['H', 'Z'];

/** The settings of orders, or a failure that names everything that does not fit at once. */
export function orderCodesOf(settings: AmetrasSettings): OrderCodes {
  const problems: string[] = [];
  const number = (label: string, value: string) => {
    if (!/^\d{1,9}$/.test(value.trim())) problems.push(`${label} must be a whole number.`);
    return Number(value);
  };
  const pairs = (label: string, text: string) => {
    const read = pairsIn(text);
    if (read.size === 0) problems.push(`${label} is empty.`);
    if ([...read.values()].includes('')) problems.push(`${label} holds an entry without a code. Write it as DE=D, AT=A.`);
    return read;
  };
  const deliveries = pairs('Shipping methods', settings.moeveDeliveries);
  if ([...deliveries.values()].some((code) => COLLECTED.includes(code.toUpperCase()))) {
    problems.push('Shipping methods names a code for goods the buyer collects, H or Z: such orders are not handed over yet.');
  }
  if (!settings.moevePriceCode) problems.push('Price code is empty.');
  const article = settings.moeveShippingArticle ? articleOf(settings.moeveShippingArticle) : undefined;
  if (settings.moeveShippingArticle && !article) problems.push('Shipping article must be written as 0001234-01.');

  const codes: OrderCodes = {
    store: number('Store', settings.moeveStore),
    currency: currencyOf(settings),
    decimalPoint: settings.moeveDecimalPoint,
    countries: pairs('Countries', settings.moeveCountries),
    payments: pairs('Payment methods', settings.moevePayments),
    deliveries,
    salutation: number('Salutation', settings.moeveSalutation),
    deliveryKey: number('Delivery key', settings.moeveDeliveryKey),
    priceCode: settings.moevePriceCode,
    ...(settings.moevePlanningCode && { planningCode: settings.moevePlanningCode }),
    ...(settings.moeveCode1 && { code1: settings.moeveCode1 }),
    ...(article && { shipping: { article, priceCode: settings.moeveShippingPriceCode || '1' } }),
    informationType: settings.moeveInformationType || '1',
  };
  if (problems.length > 0) throw new Error(`The settings of the orders do not fit: ${problems.join(' ')}`);
  return codes;
}
