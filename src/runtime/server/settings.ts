/** The app's package name: its key in the runtime config and the owner of its tasks. */
export const AMETRAS_APP = '@laioutr/app-ametras';

/** The settings of `laioutr.manifest.json`, as the deployment hands them over. */
export interface AmetrasSettings {
  /** Where MÖVE's web service, or the gateway in front of it, answers. */
  moeveUrl: string;
  /** The number of the company the shop trades under. */
  moeveCompanyId: string;
  /** The user MÖVE opens a session for. */
  moeveUserName: string;
  /** A header the gateway in front of MÖVE asks for, such as `x-api-key`. */
  moeveHeaderName: string;
  moeveHeaderValue: string;
  /** A Productr API token issued for the connected system `ametras`. */
  productrToken: string;
  /** Where the web service of MÖVE's Artikelmanager answers; without it no products and prices are taken over. */
  moeveArticlesUrl: string;
  /** The key of the Productr family new products are made in; without one no products are taken over. */
  productrFamily: string;
  /** Which attribute a text, property or measure of MÖVE goes to, written `Farbe=color`. */
  moeveAttributes: string;
  /** The keys of the price lists for MÖVE's sales prices, advertised prices and recommended ones. */
  productrPriceList: string;
  productrSalePriceList: string;
  productrRecommendedPriceList: string;
  /** Which of MÖVE's stores fill which stock source, written `501=default`; without one no stock is taken over. */
  moeveStockStores: string;
  /** A token of Checkoutr's API for process systems; without one no orders are exchanged. */
  checkoutrToken: string;
  /** The day from which orders go to MÖVE; without one none do. */
  checkoutrOrdersFrom: string;
  /** The number of the shop's store: its articles and prices are read, and its orders booked there. */
  moeveStore: string;
  /** The currency MÖVE trades in; EUR while empty. */
  moeveCurrency: string;
  /** Whether MÖVE writes 19.99 where others write 1999. */
  moeveDecimalPoint: boolean;
  /** MÖVE's codes by ours, written `DE=D, AT=A`. */
  moeveCountries: string;
  moevePayments: string;
  moeveDeliveries: string;
  /** The code of a buyer whose salutation nobody asked. */
  moeveSalutation: string;
  moeveDeliveryKey: string;
  moevePriceCode: string;
  moevePlanningCode: string;
  moeveCode1: string;
  /** The article shipping costs are booked as. */
  moeveShippingArticle: string;
  moeveShippingPriceCode: string;
  moeveInformationType: string;
}

/** The currency MÖVE trades in: it names none with its amounts. */
export const currencyOf = ({ moeveCurrency }: Pick<AmetrasSettings, 'moeveCurrency'>) => moeveCurrency.trim().toUpperCase() || 'EUR';

/** What every task signs in with, as the form calls it. */
const ACCESS = {
  moeveUrl: 'MÖVE address',
  moeveCompanyId: 'MÖVE company number',
  moeveUserName: 'MÖVE user name',
  productrToken: 'Productr token',
} as const;
const ACCESS_NAMES = Object.keys(ACCESS) as (keyof typeof ACCESS)[];

const givenIn = (runtimeConfig: Record<string, unknown>) => (runtimeConfig[AMETRAS_APP] ?? {}) as Partial<AmetrasSettings>;

/** The app's settings as this deployment holds them, or a failure that names what is missing of the access. */
export function settingsOf(runtimeConfig: Record<string, unknown>): AmetrasSettings {
  const given = givenIn(runtimeConfig);
  const missing = ACCESS_NAMES.filter((name) => !given[name]);
  if (missing.length > 0) {
    throw new Error(
      `Not set: ${missing.map((name) => ACCESS[name]).join(', ')}. Fill it in under Configuration and deploy the environment.`
    );
  }
  return given as AmetrasSettings;
}

/**
 * The same for a task on a schedule: an app nobody has set up yet is no failure, and trying again would not set it up.
 * A part of the access missing is one: a shop in use would stop handing over its orders unnoticed.
 */
export function settingsIfSet(runtimeConfig: Record<string, unknown>, log: { warn(message: string): void }): AmetrasSettings | undefined {
  const given = givenIn(runtimeConfig);
  if (ACCESS_NAMES.some((name) => given[name])) return settingsOf(runtimeConfig);
  log.warn('Nothing was done: the app is not set up. Fill in its settings under Configuration and deploy the environment.');
  return undefined;
}
