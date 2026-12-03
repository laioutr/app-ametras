import { defineBuildConfig } from 'unbuild';

export default defineBuildConfig({
  // Other unbuild configuration...
  externals: [
    // Add other external dependencies if you have them...
    'defu',
    '@parcel/watcher',
    '@laioutr-core/frontend-core',
    '@laioutr-core/kit',
    // The hook payload names h3's event type; every Nuxt project ships h3, so the declarations import it instead of inlining it.
    'h3',
  ],
});
