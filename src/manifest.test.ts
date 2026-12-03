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
  orderBlockCodes: true,
  handlingDays: true,
  outstandingSign: true,
  scheduling: true,
  customerCard: true,
  appointments: true,
  addressLookup: true,
  newsletter: true,
  shippingCostArticles: true,
  shippingPriceCode: true,
  priceCodeByShippingMethod: true,
  discountArticle: true,
  paymentReferences: true,
  pickupDispatch: true,
  typeOfInformation: true,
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

  // A select lists its choices itself; a JSON value needs an example of its shape.
  it('shows an example in the description of every JSON retailer setting', () => {
    const retailer = manifest.configSettings.sections.find((section) => section.label === 'Retailer setup');
    for (const field of retailer?.fields.filter((each) => each.type === 'json') ?? []) {
      expect(field.description, field.name).toMatch(/Example: [[{]/);
    }
    expect(retailer?.fields.map((field) => field.name)).toEqual(
      expect.arrayContaining([
        'stores',
        'orderBlockCodes',
        'handlingDays',
        'outstandingSign',
        'scheduling',
        'customerCard',
        'appointments',
        'addressLookup',
        'newsletter',
        'shippingCostArticles',
        'shippingPriceCode',
        'priceCodeByShippingMethod',
        'discountArticle',
        'paymentReferences',
        'pickupDispatch',
        'typeOfInformation',
      ])
    );
  });

  it.each([
    ['codeMappings', ['orderStatus', 'orderDeliveryStatus', 'positionStatus', 'statusLabels', 'dayTime', 'couponType', 'couponStatus']],
    ['scheduling', ['scope', 'kitchenStoreKeys', 'skipSupplierNumbers', 'skipAssetCodes', 'excludeDeliveryBlocked', 'excludeBooked']],
    ['customerCard', ['createOperation', 'medium', 'origin']],
    ['appointments', ['maxDateRequests', 'defaultDayTimeCode']],
    ['addressLookup', ['defaultCountry']],
    ['newsletter', ['flag', 'channels']],
    ['stores', ['dispatchCode', 'dispatchNumber']],
    ['paymentReferences', ['prefix', 'lastChars']],
    ['pickupDispatch', ['code', 'number']],
  ])('describes every key of %s, in words and in its example', (name, keys) => {
    const description = (fields.find((each) => each.name === name) as { description?: string } | undefined)?.description ?? '';
    const example = description.slice(description.indexOf('Example: '));
    for (const key of keys) {
      expect(description.slice(0, description.indexOf('Example: ')), key).toContain(key);
      expect(example, key).toContain(`"${key}"`);
    }
  });

  it('tells that the newsletter is off until switched on, unlike every other feature', () => {
    const description = (fields.find((each) => each.name === 'features') as { description?: string } | undefined)?.description ?? '';
    expect(description).toMatch(/newsletter is off until/);
  });

  it('offers the two signs of the open amount, negative by default', () => {
    const field = fields.find((each) => each.name === 'outstandingSign') as {
      type: string;
      default?: string;
      options?: { value: string }[];
    };
    expect(field).toMatchObject({ type: 'select', default: 'negative' });
    expect(field.options?.map((option) => option.value)).toEqual(['negative', 'positive']);
  });

  it('names mandatory fields by operation and input field, as the handover checks them', () => {
    const description = (fields.find((each) => each.name === 'mandatoryFields') as { description?: string } | undefined)?.description ?? '';
    expect(description).toContain('"createCustomer": ["customer.dateOfBirth"]');
  });

  it('keeps the gateway headers, and only them, secret', () => {
    expect(fields.filter((field) => field.type === 'secret').map((field) => field.name)).toEqual(['gatewayHeaders']);
  });
});
