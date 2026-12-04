import { fileURLToPath } from 'node:url';
import { loadNuxt } from '@nuxt/kit';
import { describe, expect, it } from 'vitest';
import AmetrasModule from '../src/module';

const rootDir = fileURLToPath(new URL('./fixtures/settings', import.meta.url));

const setUpWith = async (options: Record<string, unknown>) => {
  const nuxt = await loadNuxt({ cwd: rootDir, ready: false, overrides: { modules: [[AmetrasModule, options]] } });
  try {
    await nuxt.ready();
  } finally {
    await nuxt.close();
  }
};

describe('module setup', () => {
  it('fails the build on a malformed setting, naming the option', async () => {
    await expect(setUpWith({ transport: 'fixtures', defaultStoreKey: 501, features: { stock: 'false' } })).rejects.toThrow(
      /@laioutr-app\/ametras: the option "features\.stock"/
    );
  });

  it('fails the build on a malformed code mapping, naming the option and the key', async () => {
    await expect(setUpWith({ transport: 'fixtures', defaultStoreKey: 501, codeMappings: { salutation: { mr: 1 } } })).rejects.toThrow(
      /"codeMappings\.salutation\.mr"/
    );
  });
});
