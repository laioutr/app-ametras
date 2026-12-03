import MyModule from '../../../src/module';

export default defineNuxtConfig({
  modules: [[MyModule, { transport: 'fixtures' }], '@laioutr-core/frontend-core'],
});
