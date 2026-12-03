import { defineNitroPlugin, useRuntimeConfig } from '#imports';
import { ametrasConfig } from '../../lib/config';

// Every app's orchestr requests run this app's request setup, so a broken setting stops the server here, at start,
// rather than failing them all one by one.
export default defineNitroPlugin(() => {
  ametrasConfig(useRuntimeConfig().ametras);
});
