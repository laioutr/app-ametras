import { existsSync, readFileSync } from 'node:fs';
import placeholderRc from './fixtures/laioutrrc.json';
import srcModule from '../src/module';

const rcPath = new URL('../laioutrrc.json', import.meta.url);

// Until `pnpm rc:fetch` has written your project's configuration, the playground runs on a
// placeholder project, so a fresh clone and CI start without one.
const laioutrrc = existsSync(rcPath) ? JSON.parse(readFileSync(rcPath, 'utf8')) : placeholderRc;

// Disable project secret key for playground
laioutrrc.laioutr.projectSecretKey = false;

export default defineNuxtConfig({
  modules: [
    [
      srcModule,
      {
        transport: 'fixtures',
        defaultStoreKey: 501,
        stores: [
          {
            key: 501,
            name: 'Central warehouse',
            kind: 'warehouse',
            storehouseLocationCode: 'L',
            safetyStock: 1,
            dispatchKeys: ['H501'],
            address: { address1: 'Lagerstraße 1', city: 'Beispielstadt', postalCode: '12345', countryCode: 'DE' },
          },
          { key: 502, name: 'North showroom', kind: 'showroom', storehouseLocationCode: 'S' },
        ],
      },
    ],
    '@pinia/nuxt', // Added to show in devtools
    '@laioutr-core/frontend-core',
    '@laioutr-core/devtools',
  ],
  laioutr: {
    laioutrrc,
  },
  devtools: { enabled: true },
  compatibilityDate: '2025-09-11',
});
