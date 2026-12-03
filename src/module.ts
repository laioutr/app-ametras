import { createResolver, defineNuxtModule, installModule } from '@nuxt/kit';
import { defu } from 'defu';
import { assertLiveConnection, parseGatewayHeaders } from './runtime/shared/config';
import { registerLaioutrApp } from '@laioutr-core/kit';
import type {
  AmetrasAddressLookupOptions,
  AmetrasAppointmentOptions,
  AmetrasCodeMappings,
  AmetrasCustomerCardOptions,
  AmetrasDispatch,
  AmetrasFeature,
  AmetrasNewsletterOptions,
  AmetrasPaymentReference,
  AmetrasSchedulingOptions,
  AmetrasStore,
  OutstandingSign,
} from './runtime/shared/config';
import type { Nuxt } from '@nuxt/schema';
import type { H3Event } from 'h3';
import { name, version } from '../package.json';

/** The options a project sets for this app, from Cockpit through `laioutr.manifest.json`. */
export interface ModuleOptions {
  /** The MÖVE gateway URL. Required unless `transport` is `fixtures`. */
  endpoint: string;
  /** The MÖVE company the storefront trades under. Required unless `transport` is `fixtures`. */
  companyId: number;
  /** The dialog name MÖVE records on every request this app sends. */
  dialogName: string;
  /** The user MÖVE's session request signs in as. Required unless `transport` is `fixtures`. */
  userName: string;
  /** The MÖVE store a request without a store of its own is booked to. */
  defaultStoreKey: number;
  /** ISO 4217 currency of every amount. */
  currency: string;
  /** Whether MÖVE writes amounts with a decimal point instead of in cents. */
  amountsWithDecimalPoint: boolean;
  /** Headers a gateway in front of MÖVE requires, such as an API key. Secret; the Cockpit delivers it as a JSON string. */
  gatewayHeaders?: Record<string, string>;
  /** Switches a MÖVE feature on or off for this retailer. */
  features?: Partial<Record<AmetrasFeature, boolean>>;
  /** Input fields of a MÖVE operation the order handover must fill, per operation name; nested fields are joined by a dot. */
  mandatoryFields?: Record<string, string[]>;
  /** Maps Laioutr-side identifiers to the codes this retailer's MÖVE uses. */
  codeMappings?: AmetrasCodeMappings;
  /** The retailer's warehouses and showrooms by MÖVE store key. */
  stores?: AmetrasStore[];
  /** MÖVE order-block values that mean an article cannot be ordered. Defaults to `['J']`. */
  orderBlockCodes?: string[];
  /** Working days from stock to dispatch, per MÖVE delivery type. */
  handlingDays?: Record<string, number>;
  /** Which sign of an order's MÖVE bottom line means the customer still owes it. Defaults to `negative`. */
  outstandingSign?: OutstandingSign;
  /** Which positions must be ready before the customer may book a delivery or pickup. */
  scheduling?: AmetrasSchedulingOptions;
  /** Which MÖVE operation issues a customer card, and the medium and origin it records. */
  customerCard?: AmetrasCustomerCardOptions;
  /** How often a request for delivery dates may ask MÖVE, and the day-time code a delivery is booked with by default. */
  appointments?: AmetrasAppointmentOptions;
  /** The country an address lookup searches when the request names none. */
  addressLookup?: AmetrasAddressLookupOptions;
  /** The value MÖVE's newsletter flag is set to, and the channels a subscription sets. */
  newsletter?: AmetrasNewsletterOptions;
  /** Shipping method to the MÖVE article id (`NNNNNNN-NN`) the handover books shipping costs above 0 as. */
  shippingCostArticles?: Record<string, string>;
  /** The MÖVE price code of the shipping-cost position. Defaults to `1`. */
  shippingPriceCode?: string;
  /** Shipping method to the MÖVE price code of the order's positions, in place of `codeMappings.position.priceCode`. */
  priceCodeByShippingMethod?: Record<string, string>;
  /** The MÖVE article id promotion and credit lines are booked as; without it the handover refuses such lines. */
  discountArticle?: string;
  /** Per means of payment, how the payment provider's transaction reference is written into MÖVE. */
  paymentReferences?: Record<string, AmetrasPaymentReference>;
  /** The place of dispatch of a pickup when its store names none. Defaults to `L` and 1. */
  pickupDispatch?: AmetrasDispatch;
  /** The type of information MÖVE records on a handed-over sales contract. Defaults to `1`. */
  typeOfInformation?: string;
  /** `fixtures` answers from synthetic data instead of calling MÖVE. Development only. */
  transport: 'live' | 'fixtures';
  /** Milliseconds before a MÖVE call is given up. */
  timeoutMs: number;
}

/** What only the server reads under `runtimeConfig.ametras`; nothing of this app is public. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface RuntimeConfigModulePrivate extends ModuleOptions {}

declare module 'nitropack' {
  interface NitroRuntimeHooks {
    /**
     * Bail: the project's identity provider sets `result.value` to the MÖVE customer number of the signed-in visitor.
     * Left unset, the visitor is a guest and every handler that needs a customer answers as unauthenticated.
     */
    'ametras:customer:resolve': (payload: { event: H3Event; result: { value?: number } }) => void | Promise<void>;
  }
}

const CONFIG_KEY = 'ametras';

export default defineNuxtModule<Partial<ModuleOptions>>({
  meta: {
    name,
    version,
    configKey: name, // configKey must match package name
  },
  // Default configuration options of the Nuxt module
  defaults: {
    dialogName: 'Laioutr',
    currency: 'EUR',
    amountsWithDecimalPoint: false,
    transport: 'live',
    timeoutMs: 8000,
  },
  async setup(rawOptions, nuxt) {
    // Under `fixtures` a project sets no connection, so the required options can be absent here.
    const options = { ...rawOptions, gatewayHeaders: parseGatewayHeaders(rawOptions.gatewayHeaders) } as ModuleOptions;

    // The module builder boots this package without any project settings to generate its types.
    const isBuilderPrepare = nuxt.options._prepare && nuxt.options.rootDir === createResolver(import.meta.url).resolve('..');
    assertLiveConnection({
      appName: name,
      transport: options.transport,
      endpoint: options.endpoint,
      companyId: options.companyId,
      userName: options.userName,
      isBuilderPrepare,
    });

    const { resolve } = createResolver(import.meta.url);
    const resolveRuntimeModule = (path: string) => resolve('./runtime', path);

    nuxt.options.build.transpile.push(resolve('./runtime'));

    // Served from the site root; everything in it sits under `app-ametras/`.
    nuxt.options.nitro.publicAssets ??= [];
    nuxt.options.nitro.publicAssets.push({ dir: resolveRuntimeModule('./app/public'), maxAge: 60 * 60 * 24 * 7 });

    nuxt.options.runtimeConfig[CONFIG_KEY] = defu(nuxt.options.runtimeConfig[CONFIG_KEY] as Parameters<typeof defu>[0], options);

    // Apply runtime config types for this module
    applyRuntimeConfigTypes(nuxt);

    // Setup TypeScript configuration for the module during development.
    // This makes type checking respect server and client separation within the module.
    applyTypeScriptConfig(nuxt, resolve);

    await registerLaioutrApp({
      name,
      version,
      orchestrDirs: [resolveRuntimeModule('server/orchestr')],
    });

    // Install peer-dependency modules only on prepare-step.
    // This makes auto-imports and import-aliases work. Remove any modules you might not need.
    if (nuxt.options._prepare) {
      await installModule('@nuxt/image');
      await installModule('@laioutr-core/frontend-core');
      await installModule('@laioutr-core/orchestr');
    }

    // Shared
    // Imports and other stuff which is shared between client and server

    // Client
    // Add plugins, composables, etc.

    // Server
    // Add server-only imports, etc.
  },
});

const applyRuntimeConfigTypes = (nuxt: Nuxt) => {
  const { resolve } = createResolver(import.meta.url);
  const typed = (config: unknown, type: string) => ({
    ...(config as Record<string, unknown>),
    $schema: { tsType: `import(${JSON.stringify(resolve('./module'))}).${type}` },
  });

  nuxt.hook('app:templates', (app) => {
    const index = app.templates.findIndex((template) => template.filename === 'types/schema.d.ts');
    const schema = app.templates[index];
    const getContents = schema?.getContents;
    if (!schema || !getContents) return;
    app.templates[index] = {
      ...schema,
      getContents: (data) => {
        const { runtimeConfig } = data.nuxt.options;
        const options = Object.create(data.nuxt.options, {
          runtimeConfig: {
            value: {
              ...runtimeConfig,
              [CONFIG_KEY]: typed(runtimeConfig[CONFIG_KEY], 'RuntimeConfigModulePrivate'),
            },
          },
        });
        return getContents({ ...data, nuxt: Object.create(data.nuxt, { options: { value: options } }) });
      },
    };
  });
};

const applyTypeScriptConfig = (nuxt: Nuxt, resolve: (...path: string[]) => string) => {
  if (nuxt.options._prepare && nuxt.options.rootDir === resolve('..')) {
    const serverRuntime = resolve('./runtime/server');
    nuxt.hook('prepare:types', ({ tsConfig }) => {
      tsConfig.exclude = [...(tsConfig.exclude ?? []), serverRuntime, resolve('../playground')];
    });
    nuxt.hook('nitro:init', (nitro) => {
      nitro.hooks.hook('types:extend', ({ tsConfig }) => {
        if (!tsConfig) return;
        tsConfig.include = [...(tsConfig.include ?? []).filter((path) => !path.endsWith('**/*')), serverRuntime];
      });
    });
  }
};
