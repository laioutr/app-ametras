import { defineOrchestr, useNitroApp, useRuntimeConfig } from '#imports';
import { name } from '../../../../package.json';
import { ametrasConfig, moeveClientOf } from '../lib/config';
import { resolveCustomerNumber } from '../lib/customer';

export const defineAmetras = defineOrchestr
  .meta({
    app: name,
    label: 'Ametras MÖVE',
    logoUrl: '/app-ametras/logo.svg',
  })
  .extendRequest(({ event }) => {
    const config = ametrasConfig(useRuntimeConfig().ametras);
    const { hooks } = useNitroApp();
    // Memoised so every handler of the request sees the same visitor and the identity provider is asked once.
    let customer: Promise<number> | undefined;
    const customerNumber = () => (customer ??= resolveCustomerNumber(hooks, event));
    return { context: { moeve: moeveClientOf(config), customerNumber, config } };
  });

export const defineAmetrasQuery = defineAmetras.queryHandler;
export const defineAmetrasLink = defineAmetras.linkHandler;
export const defineAmetrasComponentResolver = defineAmetras.componentResolver;
export const defineAmetrasAction = defineAmetras.actionHandler;
export const defineAmetrasQueryTemplateProvider = defineAmetras.queryTemplateProvider;
