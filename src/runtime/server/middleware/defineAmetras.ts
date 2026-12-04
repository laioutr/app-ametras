import { defineOrchestr, useNitroApp, useRuntimeConfig } from '#imports';
import { name } from '../../../../package.json';
import { ametrasConfig } from '../lib/config';
import { ametrasRequestContext } from '../lib/context';

export const defineAmetras = defineOrchestr
  .meta({
    app: name,
    label: 'Ametras MÖVE',
    logoUrl: '/app-ametras/logo.svg',
  })
  .extendRequest(({ event, audience }) => ({
    context: ametrasRequestContext(ametrasConfig(useRuntimeConfig().ametras), useNitroApp().hooks, event, audience),
  }));

export const defineAmetrasQuery = defineAmetras.queryHandler;
export const defineAmetrasLink = defineAmetras.linkHandler;
export const defineAmetrasComponentResolver = defineAmetras.componentResolver;
export const defineAmetrasAction = defineAmetras.actionHandler;
export const defineAmetrasQueryTemplateProvider = defineAmetras.queryTemplateProvider;
