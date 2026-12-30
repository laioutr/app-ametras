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
      checkoutrToken: options.checkoutrToken ?? '',
    } satisfies AmetrasSettings;

    await registerLaioutrApp({ name, version, taskDirs: [resolve('./runtime/server/tasks')] });

    // Only for this package's own types: a project brings frontend-core itself.
    if (nuxt.options._prepare) await installModule('@laioutr-core/frontend-core');
  },
});

export default module;
