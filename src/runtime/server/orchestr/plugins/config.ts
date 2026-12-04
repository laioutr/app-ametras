import { defineNitroPlugin, useRuntimeConfig } from '#imports';
import { ametrasConfig } from '../../lib/config';

// The build checked the module options, but `NUXT_AMETRAS_*` variables can still change them at runtime. Every app's
// orchestr requests run this app's request setup, so a broken setting stops the server here rather than failing them all.
export default defineNitroPlugin(() => {
  ametrasConfig(useRuntimeConfig().ametras);
});
