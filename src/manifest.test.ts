import { describe, expect, it } from 'vitest';
import { validateAppManifest } from '@laioutr-core/core-types/app';
import type { ModuleOptions } from './module';
import manifest from '../laioutr.manifest.json';

const OPTIONS: Record<keyof ModuleOptions, true> = {
  endpoint: true,
  companyId: true,
  dialogName: true,
  userName: true,
  defaultStoreKey: true,
  currency: true,
  amountsWithDecimalPoint: true,
  gatewayHeaders: true,
  features: true,
  mandatoryFields: true,
  codeMappings: true,
  stores: true,
  transport: true,
  timeoutMs: true,
};

// `transport` is a development switch for fixtures and is not offered to projects.
const NOT_IN_MANIFEST: (keyof ModuleOptions)[] = ['transport'];

const fields = manifest.configSettings.sections.flatMap((section): { name: string; type: string }[] => section.fields);

describe('laioutr.manifest.json', () => {
  it('is a sound manifest', () => {
    expect(validateAppManifest(manifest)).toEqual([]);
  });

  it('offers exactly the options a project sets', () => {
    expect(fields.map((field) => field.name).sort()).toEqual(
      Object.keys(OPTIONS)
        .filter((key) => !NOT_IN_MANIFEST.includes(key as keyof ModuleOptions))
        .sort()
    );
  });

  it('keeps the gateway headers, and only them, secret', () => {
    expect(fields.filter((field) => field.type === 'secret').map((field) => field.name)).toEqual(['gatewayHeaders']);
  });
});
