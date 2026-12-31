import { createResolver, defineNuxtModule, installModule } from '@nuxt/kit';
import { registerLaioutrApp } from '@laioutr-core/kit';
import type { AmetrasSettings } from './runtime/server/settings';
import type { NuxtModule } from '@nuxt/schema';
import { name, version } from '../package.json';

export type ModuleOptions = Partial<AmetrasSettings>;

const module: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: { name, version, configKey: name },
  defaults: {},
  async setup(options, nuxt) {
    const { resolve } = createResolver(import.meta.url);
    nuxt.options.build.transpile.push(resolve('./runtime'));

    // Private runtime config only: no access may reach a browser.
    nuxt.options.runtimeConfig[name] = {
      moeveUrl: options.moeveUrl ?? '',
      moeveCompanyId: String(options.moeveCompanyId ?? ''),
      moeveUserName: options.moeveUserName ?? '',
      moeveHeaderName: options.moeveHeaderName ?? '',
      moeveHeaderValue: options.moeveHeaderValue ?? '',
      productrToken: options.productrToken ?? '',
      moeveArticlesUrl: options.moeveArticlesUrl ?? '',
      productrFamily: options.productrFamily ?? '',
      moeveAttributes: options.moeveAttributes ?? '',
      productrPriceList: options.productrPriceList ?? '',
      productrSalePriceList: options.productrSalePriceList ?? '',
      productrRecommendedPriceList: options.productrRecommendedPriceList ?? '',
      moeveStockStores: options.moeveStockStores ?? '',
      checkoutrToken: options.checkoutrToken ?? '',
      checkoutrOrdersFrom: options.checkoutrOrdersFrom ?? '',
      moeveStore: String(options.moeveStore ?? ''),
      moeveCurrency: options.moeveCurrency ?? '',
      moeveDecimalPoint: options.moeveDecimalPoint === true,
      moeveCountries: options.moeveCountries ?? '',
      moevePayments: options.moevePayments ?? '',
      moeveDeliveries: options.moeveDeliveries ?? '',
      moeveSalutation: String(options.moeveSalutation ?? ''),
      moeveDeliveryKey: String(options.moeveDeliveryKey ?? ''),
      moevePriceCode: String(options.moevePriceCode ?? ''),
      moevePlanningCode: String(options.moevePlanningCode ?? ''),
      moeveCode1: options.moeveCode1 ?? '',
      moeveShippingArticle: options.moeveShippingArticle ?? '',
      moeveShippingPriceCode: String(options.moeveShippingPriceCode ?? ''),
      moeveInformationType: String(options.moeveInformationType ?? ''),
    } satisfies AmetrasSettings;

    await registerLaioutrApp({ name, version, taskDirs: [resolve('./runtime/server/tasks')] });

    // Only for this package's own types: a project brings frontend-core itself.
    if (nuxt.options._prepare) await installModule('@laioutr-core/frontend-core');
  },
});

export default module;

// The hooks a project maps its orders and products with, typed for its server plugins.
export type { MapOrder, MapProduct, Order, ProductRow, SalesContract } from './runtime/server/hooks';
