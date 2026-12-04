import MyModule from '../../../src/module';

export default defineNuxtConfig({
  modules: [[MyModule, { transport: 'fixtures', defaultStoreKey: 501 }], '@laioutr-core/frontend-core'],
});
