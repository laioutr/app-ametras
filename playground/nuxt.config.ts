import { fileURLToPath } from 'node:url';
import srcModule from '../src/module';

export default defineNuxtConfig({
  modules: [
    // @ts-expect-error ModuleOptions type doesn't match
    srcModule,
    '@laioutr-core/frontend-core',
  ],
  alias: {
    '@laioutr/app-ametras': fileURLToPath(new URL('../src', import.meta.url)),
  },
  // From the environment, so no access is ever written into this file.
  '@laioutr/app-ametras': {
    moeveUrl: process.env.MOEVE_URL,
    moeveCompanyId: process.env.MOEVE_COMPANY_ID,
    moeveUserName: process.env.MOEVE_USER_NAME,
    moeveHeaderName: process.env.MOEVE_HEADER_NAME,
    moeveHeaderValue: process.env.MOEVE_HEADER_VALUE,
    productrToken: process.env.PRODUCTR_TOKEN,
    checkoutrToken: process.env.CHECKOUTR_TOKEN,
  },
  telemetry: false,
  future: { compatibilityVersion: 4 },
  compatibilityDate: '2024-11-11',
});
