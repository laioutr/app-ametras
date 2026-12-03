import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'pure',
          include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
          exclude: [...configDefaults.exclude],
        },
      },
      // A full Nuxt build of the fixture; kept apart so the pure suites stay fast.
      { test: { name: 'e2e', include: ['test/basic.test.ts'] } },
    ],
  },
});
