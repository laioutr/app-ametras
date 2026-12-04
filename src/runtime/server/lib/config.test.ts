import { afterEach, describe, expect, it, vi } from 'vitest';
import { ametrasConfig, defaultStoreKeyOf, isEnabled } from './config';
import type { AmetrasConfig } from './config';

const live = () => ({
  endpoint: 'https://gateway.example/moeve',
  companyId: 1,
  dialogName: 'Laioutr',
  userName: 'WEBSHOP',
  defaultStoreKey: 10,
  currency: 'EUR',
  amountsWithDecimalPoint: false,
  transport: 'live',
  timeoutMs: 8000,
});

const store = () => ({ key: 501, name: 'Lager', kind: 'warehouse' });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ametrasConfig', () => {
  it('reads the runtime config into a deeply frozen copy', () => {
    const raw = { ...live(), features: { stock: false }, stores: [{ key: 10, name: 'Lager', kind: 'warehouse' }] };
    const config = ametrasConfig(raw);

    expect(config).toMatchObject({ endpoint: 'https://gateway.example/moeve', companyId: 1, currency: 'EUR', transport: 'live' });
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.features)).toBe(true);
    expect(Object.isFrozen(config.stores?.[0])).toBe(true);
    raw.features.stock = true;
    expect(config.features?.stock).toBe(false);
  });

  it('reads the same runtime config object only once', () => {
    const raw = live();
    expect(ametrasConfig(raw)).toBe(ametrasConfig(raw));
    expect(ametrasConfig(live())).not.toBe(ametrasConfig(raw));
  });

  it('parses gateway headers delivered as a JSON string', () => {
    expect(ametrasConfig({ ...live(), gatewayHeaders: '{"x-api-key":"k"}' }).gatewayHeaders).toEqual({ 'x-api-key': 'k' });
  });

  it('runs on fixtures without endpoint, company and user', () => {
    const config = ametrasConfig({
      defaultStoreKey: 10,
      dialogName: 'Laioutr',
      currency: 'EUR',
      amountsWithDecimalPoint: false,
      transport: 'fixtures',
      timeoutMs: 8000,
    });
    expect(config).toMatchObject({ transport: 'fixtures', endpoint: '', companyId: 0, userName: '' });
  });

  it.each([
    ['a missing config', undefined, /ametras/],
    ['a live config without endpoint', { ...live(), endpoint: '' }, /"endpoint"/],
    ['a live config without user', { ...live(), userName: undefined }, /"userName"/],
    ['an unknown transport', { ...live(), transport: 'soap' }, /"transport"/],
    ['a timeout that is not positive', { ...live(), timeoutMs: 0 }, /"timeoutMs"/],
    ['a currency that is not ISO 4217', { ...live(), currency: '€' }, /"currency"/],
    ['a company that is not a positive integer', { ...live(), companyId: 1.5 }, /"companyId"/],
    ['gateway headers that are not an object', { ...live(), gatewayHeaders: '["x"]' }, /"gatewayHeaders"/],
    ['a default store key that is text', { ...live(), defaultStoreKey: '501' }, /"defaultStoreKey"/],
    ['a default store key that is not a positive integer', { ...live(), defaultStoreKey: 1.5 }, /"defaultStoreKey"/],
    ['a default store key of 0', { ...live(), defaultStoreKey: 0 }, /"defaultStoreKey"/],
    ['no default store key while stock is on', { ...live(), defaultStoreKey: undefined }, /"defaultStoreKey".*stock/],
    [
      'no default store key while customer cards are on',
      { ...live(), defaultStoreKey: undefined, features: { stock: false, selectionOrders: false } },
      /"defaultStoreKey".*customerCard/,
    ],
    [
      'no default store key while selection orders are on',
      { ...live(), defaultStoreKey: undefined, features: { stock: false, customerCard: false } },
      /"defaultStoreKey".*selectionOrders/,
    ],
    ['code mappings that are not an object', { ...live(), codeMappings: [] }, /"codeMappings"/],
    ['an unknown code mapping', { ...live(), codeMappings: { salutations: { mr: '1' } } }, /"codeMappings\.salutations"/],
    ['a salutation map that is not an object', { ...live(), codeMappings: { salutation: ['1'] } }, /"codeMappings\.salutation"/],
    ['a salutation code that is not text', { ...live(), codeMappings: { salutation: { mr: 1 } } }, /"codeMappings\.salutation\.mr"/],
    ['a country code that is not text', { ...live(), codeMappings: { country: { DE: null } } }, /"codeMappings\.country\.DE"/],
    [
      'a means of payment code that is not text',
      { ...live(), codeMappings: { meansOfPayment: { paypal: ['PP'] } } },
      /"codeMappings\.meansOfPayment\.paypal"/,
    ],
    [
      'a delivery code that is not text',
      { ...live(), codeMappings: { deliveryCode: { pickup: { code: 'Z' } } } },
      /"codeMappings\.deliveryCode\.pickup"/,
    ],
    [
      'a type-of-delivery key that is not text',
      { ...live(), codeMappings: { typeOfDeliveryKey: { standard: 1 } } },
      /"codeMappings\.typeOfDeliveryKey\.standard"/,
    ],
    ['position codes that are not an object', { ...live(), codeMappings: { position: '3' } }, /"codeMappings\.position"/],
    [
      'a position price code that is not text',
      { ...live(), codeMappings: { position: { priceCode: 3 } } },
      /"codeMappings\.position\.priceCode"/,
    ],
    ['an unknown position code', { ...live(), codeMappings: { position: { pricecode: '3' } } }, /"codeMappings\.position\.pricecode"/],
    ['stores that are not a list', { ...live(), stores: { key: 1 } }, /"stores"/],
    ['a store without a numeric key', { ...live(), stores: [{ key: '501', name: 'Lager', kind: 'warehouse' }] }, /"stores\[0\]\.key"/],
    ['a store without a name', { ...live(), stores: [{ key: 501, kind: 'warehouse' }] }, /"stores\[0\]\.name"/],
    ['a store of an unknown kind', { ...live(), stores: [{ key: 501, name: 'Lager', kind: 'depot' }] }, /"stores\[0\]\.kind"/],
    [
      'the same store key twice',
      {
        ...live(),
        stores: [
          { ...store(), name: 'A' },
          { ...store(), name: 'B' },
        ],
      },
      /"stores\[1\]\.key"/,
    ],
    ['a negative safety stock', { ...live(), stores: [{ ...store(), safetyStock: -1 }] }, /"stores\[0\]\.safetyStock"/],
    ['a fractional safety stock', { ...live(), stores: [{ ...store(), safetyStock: 1.5 }] }, /"stores\[0\]\.safetyStock"/],
    [
      'an empty storehouse letter',
      { ...live(), stores: [{ ...store(), storehouseLocationCode: ' ' }] },
      /"stores\[0\]\.storehouseLocationCode"/,
    ],
    ['order-block codes that are not a list of text', { ...live(), orderBlockCodes: 'K' }, /"orderBlockCodes"/],
    ['an order-block code that is not text', { ...live(), orderBlockCodes: ['K', 1] }, /"orderBlockCodes"/],
    ['an unknown outstanding sign', { ...live(), outstandingSign: 'minus' }, /"outstandingSign"/],
    ['an unknown scheduling scope', { ...live(), scheduling: { scope: 'delivery' } }, /"scheduling\.scope"/],
    ['kitchen stores that are not store keys', { ...live(), scheduling: { kitchenStoreKeys: ['503'] } }, /"scheduling\.kitchenStoreKeys"/],
    [
      'skipped suppliers that are not numbers',
      { ...live(), scheduling: { skipSupplierNumbers: 9999 } },
      /"scheduling\.skipSupplierNumbers"/,
    ],
    ['skipped asset codes that are not text', { ...live(), scheduling: { skipAssetCodes: [1] } }, /"scheduling\.skipAssetCodes"/],
    [
      'a delivery-block switch that is not a boolean',
      { ...live(), scheduling: { excludeDeliveryBlocked: 'no' } },
      /"scheduling\.excludeDeliveryBlocked"/,
    ],
    ['a booking switch that is not a boolean', { ...live(), scheduling: { excludeBooked: 0 } }, /"scheduling\.excludeBooked"/],
    [
      'an order status that is not canonical',
      { ...live(), codeMappings: { orderStatus: { '8': 'done' } } },
      /"codeMappings\.orderStatus\.8"/,
    ],
    [
      'a position status that is not a delivery status',
      { ...live(), codeMappings: { positionStatus: { '7': 'late' } } },
      /"codeMappings\.positionStatus\.7"/,
    ],
    [
      'an order delivery status that is not a delivery status',
      { ...live(), codeMappings: { orderDeliveryStatus: { '4': 'late' } } },
      /"codeMappings\.orderDeliveryStatus\.4"/,
    ],
    ['a status label that is not text', { ...live(), codeMappings: { statusLabels: { '8': 8 } } }, /"codeMappings\.statusLabels\.8"/],
    ['dispatch keys that are not text', { ...live(), stores: [{ ...store(), dispatchKeys: 'H501' }] }, /"stores\[0\]\.dispatchKeys"/],
    [
      'a dispatch key two stores claim',
      {
        ...live(),
        stores: [
          { ...store(), dispatchKeys: ['H501'] },
          { ...store(), key: 502, dispatchKeys: ['H501'] },
        ],
      },
      /"stores\[1\]\.dispatchKeys".*H501/,
    ],
    ['an address without a city', { ...live(), stores: [{ ...store(), address: { address1: 'Weg 1' } }] }, /"stores\[0\]\.address"/],
    [
      'opening hours without a schedule',
      { ...live(), stores: [{ ...store(), openingHours: { timeZone: 'Europe/Berlin' } }] },
      /"stores\[0\]\.openingHours"/,
    ],
    ['customer card settings that are not an object', { ...live(), customerCard: 'D' }, /"customerCard"/],
    ['an unknown card operation', { ...live(), customerCard: { createOperation: 'createCard' } }, /"customerCard\.createOperation"/],
    ['an unknown card medium', { ...live(), customerCard: { medium: 'X' } }, /"customerCard\.medium"/],
    ['an empty card origin', { ...live(), customerCard: { origin: ' ' } }, /"customerCard\.origin"/],
    ['appointment settings that are not an object', { ...live(), appointments: [] }, /"appointments"/],
    [
      'a date-request cap that is not a positive whole number',
      { ...live(), appointments: { maxDateRequests: 0 } },
      /"appointments\.maxDateRequests"/,
    ],
    ['an empty default day time', { ...live(), appointments: { defaultDayTimeCode: '' } }, /"appointments\.defaultDayTimeCode"/],
    ['a day time that is not an object', { ...live(), codeMappings: { dayTime: { V: 'morning' } } }, /"codeMappings\.dayTime\.V"/],
    ['a day time without a label', { ...live(), codeMappings: { dayTime: { V: { dayPart: 'morning' } } } }, /"codeMappings\.dayTime\.V"/],
    ['a coupon type that is not text', { ...live(), codeMappings: { couponType: { B: 1 } } }, /"codeMappings\.couponType\.B"/],
    [
      'a coupon status that is not a coupon status',
      { ...live(), codeMappings: { couponStatus: { I: 'blocked' } } },
      /"codeMappings\.couponStatus\.I"/,
    ],
    ['features that are not an object', { ...live(), features: ['newsletter'] }, /"features"/],
    ['a feature switched by the text "false"', { ...live(), features: { newsletter: 'false' } }, /"features\.newsletter".*string/],
    ['a feature switched by the text "true"', { ...live(), features: { newsletter: 'true' } }, /"features\.newsletter".*string/],
    ['a feature switched by a number', { ...live(), features: { newsletter: 1 } }, /"features\.newsletter".*number/],
    ['an unknown feature', { ...live(), features: { newsleter: true } }, /"features\.newsleter"/],
    ['address lookup settings that are not an object', { ...live(), addressLookup: 'DE' }, /"addressLookup"/],
    [
      'a default country that is no two-letter code',
      { ...live(), addressLookup: { defaultCountry: 'DEU' } },
      /"addressLookup\.defaultCountry"/,
    ],
    ['newsletter settings that are not an object', { ...live(), newsletter: [] }, /"newsletter"/],
    ['an empty newsletter flag', { ...live(), newsletter: { flag: ' ' } }, /"newsletter\.flag"/],
    ['newsletter channels that are not a list', { ...live(), newsletter: { channels: 'EM' } }, /"newsletter\.channels"/],
    ['a newsletter channel longer than two characters', { ...live(), newsletter: { channels: ['EMAIL'] } }, /"newsletter\.channels"/],
    [
      'more newsletter channels than MÖVE holds',
      { ...live(), newsletter: { channels: Array.from({ length: 11 }, (_, index) => String(index)) } },
      /"newsletter\.channels"/,
    ],
    ['mandatory fields that are not an object', { ...live(), mandatoryFields: ['street'] }, /"mandatoryFields"/],
    [
      'mandatory fields of an unknown operation',
      { ...live(), mandatoryFields: { CreateCustomer: ['customer'] } },
      /"mandatoryFields\.CreateCustomer"/,
    ],
    [
      'a mandatory field the operation does not have',
      { ...live(), mandatoryFields: { createCustomer: ['Salutation'] } },
      /"mandatoryFields\.createCustomer".*Salutation/,
    ],
    [
      'mandatory fields that are not a list',
      { ...live(), mandatoryFields: { createCustomer: 'storeKey' } },
      /"mandatoryFields\.createCustomer"/,
    ],
    ['shipping-cost articles that are not an object', { ...live(), shippingCostArticles: ['9999999-90'] }, /"shippingCostArticles"/],
    [
      'a shipping-cost article that is not a MÖVE article id',
      { ...live(), shippingCostArticles: { freight: '999999-9' } },
      /"shippingCostArticles\.freight"/,
    ],
    ['an empty shipping price code', { ...live(), shippingPriceCode: ' ' }, /"shippingPriceCode"/],
    [
      'a price code per shipping method that is not text',
      { ...live(), priceCodeByShippingMethod: { freight: 3 } },
      /"priceCodeByShippingMethod\.freight"/,
    ],
    ['a discount article that is not a MÖVE article id', { ...live(), discountArticle: '9999999' }, /"discountArticle"/],
    ['payment references that are not an object', { ...live(), paymentReferences: 'RefNr' }, /"paymentReferences"/],
    [
      'a payment reference prefix that is not text',
      { ...live(), paymentReferences: { paypal: { prefix: 1 } } },
      /"paymentReferences\.paypal"/,
    ],
    [
      'a payment reference cut that is not a positive whole number',
      { ...live(), paymentReferences: { klarna: { lastChars: 0 } } },
      /"paymentReferences\.klarna"/,
    ],
    ['a pickup dispatch without a number', { ...live(), pickupDispatch: { code: 'L' } }, /"pickupDispatch"/],
    ['a pickup dispatch with an empty code', { ...live(), pickupDispatch: { code: '', number: 1 } }, /"pickupDispatch"/],
    ['an empty type of information', { ...live(), typeOfInformation: '' }, /"typeOfInformation"/],
    ['an empty store dispatch code', { ...live(), stores: [{ ...store(), dispatchCode: ' ' }] }, /"stores\[0\]\.dispatchCode"/],
    [
      'a store dispatch number that is not whole',
      { ...live(), stores: [{ ...store(), dispatchNumber: 1.5 }] },
      /"stores\[0\]\.dispatchNumber"/,
    ],
  ])('fails with the app name on %s', (_case, raw, field) => {
    expect(() => ametrasConfig(raw)).toThrow('@laioutr-app/ametras');
    expect(() => ametrasConfig(raw)).toThrow(field);
  });
});

describe('stock settings', () => {
  it('reads the stores with their safety stock and storehouse letter', () => {
    const config = ametrasConfig({ ...live(), stores: [{ ...store(), safetyStock: 2, storehouseLocationCode: 'L' }] });
    expect(config.stores).toEqual([{ key: 501, name: 'Lager', kind: 'warehouse', safetyStock: 2, storehouseLocationCode: 'L' }]);
  });

  it('blocks ordering on J unless the retailer sets its own codes', () => {
    expect(ametrasConfig(live()).orderBlockCodes).toEqual(['J']);
    expect(ametrasConfig({ ...live(), orderBlockCodes: ['K', 'V'] }).orderBlockCodes).toEqual(['K', 'V']);
  });
});

describe('order settings', () => {
  it('reads a negative bottom line as open and schedules per partial delivery, skipping T, by default', () => {
    const config = ametrasConfig(live());
    expect(config.outstandingSign).toBe('negative');
    expect(config.scheduling).toEqual({
      scope: 'partialDelivery',
      kitchenStoreKeys: [],
      skipSupplierNumbers: [],
      skipAssetCodes: ['T'],
      excludeDeliveryBlocked: true,
      excludeBooked: true,
    });
  });

  it("reads the retailer's sign and scheduling rules", () => {
    const config = ametrasConfig({
      ...live(),
      outstandingSign: 'positive',
      scheduling: {
        scope: 'order',
        kitchenStoreKeys: [503],
        skipSupplierNumbers: [9999, 2119],
        skipAssetCodes: [' T ', 'U'],
        excludeDeliveryBlocked: false,
        excludeBooked: false,
      },
    });
    expect(config.outstandingSign).toBe('positive');
    expect(config.scheduling).toEqual({
      scope: 'order',
      kitchenStoreKeys: [503],
      skipSupplierNumbers: [9999, 2119],
      skipAssetCodes: ['T', 'U'],
      excludeDeliveryBlocked: false,
      excludeBooked: false,
    });
  });

  it('reads the status mappings and labels', () => {
    const codeMappings = {
      orderStatus: { '8': 'shipped' },
      orderDeliveryStatus: { '4': 'on-hold' },
      positionStatus: { '7': 'pending' },
      statusLabels: { '4': 'Goods received' },
    };
    expect(ametrasConfig({ ...live(), codeMappings }).codeMappings).toEqual(codeMappings);
  });

  it('reads the maps the order handover writes MÖVE codes from', () => {
    const codeMappings = {
      salutation: { mr: '1' },
      country: { DE: 'D' },
      meansOfPayment: { paypal: 'PP' },
      deliveryCode: { pickup: 'Z' },
      typeOfDeliveryKey: { standard: '1' },
      position: { priceCode: '3', planningCode: 'L', code1: 'K' },
    };
    expect(ametrasConfig({ ...live(), codeMappings }).codeMappings).toEqual(codeMappings);
  });

  it('reads the dispatch keys, address and opening hours of a pickup store', () => {
    const pickup = {
      ...store(),
      dispatchKeys: [' H501 ', 'Z501'],
      address: { address1: 'Lagerstraße 1', city: 'Beispielstadt', postalCode: '12345', countryCode: 'DE' },
      openingHours: { timeZone: 'Europe/Berlin', schedule: { '1': [{ start: '10:00', end: '19:00' }] } },
    };
    expect(ametrasConfig({ ...live(), stores: [pickup] }).stores).toEqual([{ ...pickup, dispatchKeys: ['H501', 'Z501'] }]);
  });
});

describe('appointment, customer card and coupon settings', () => {
  it('issues cards through the documented operation, online from the shop, and asks MÖVE six times for dates, by default', () => {
    const config = ametrasConfig(live());
    expect(config.customerCard).toEqual({ createOperation: 'createCustomerCard', medium: 'D', origin: 'S' });
    expect(config.appointments).toEqual({ maxDateRequests: 6 });
  });

  it("reads the retailer's card, appointment and coupon settings", () => {
    const codeMappings = {
      dayTime: { V: { dayPart: 'morning', label: 'Morning' }, G: { dayPart: 'all-day', label: 'All day' } },
      couponType: { B: 'reward' },
      couponStatus: { I: 'disabled' },
    };
    const config = ametrasConfig({
      ...live(),
      customerCard: { createOperation: 'createCustomerCard002', medium: 'P', origin: ' W ' },
      appointments: { maxDateRequests: 3, defaultDayTimeCode: ' G ' },
      codeMappings,
    });
    expect(config.customerCard).toEqual({ createOperation: 'createCustomerCard002', medium: 'P', origin: 'W' });
    expect(config.appointments).toEqual({ maxDateRequests: 3, defaultDayTimeCode: 'G' });
    expect(config.codeMappings).toEqual(codeMappings);
  });
});

describe('isEnabled', () => {
  it('treats an absent switch as on and only an explicit false as off', () => {
    const config = ametrasConfig({ ...live(), features: { stock: false, orders: true } });
    expect(isEnabled(config, 'stock')).toBe(false);
    expect(isEnabled(config, 'orders')).toBe(true);
    expect(isEnabled(config, 'coupons')).toBe(true);
    expect(isEnabled(ametrasConfig(live()), 'stock')).toBe(true);
  });

  it('keeps the newsletter off unless the retailer switches it on, and every other feature on by default', () => {
    const config = ametrasConfig(live());
    expect(isEnabled(config, 'newsletter')).toBe(false);
    expect(isEnabled(ametrasConfig({ ...live(), features: { newsletter: true } }), 'newsletter')).toBe(true);
    for (const feature of ['stock', 'orders', 'appointments', 'customerCard', 'coupons', 'selectionOrders', 'addressLookup'] as const) {
      expect(isEnabled(config, feature), feature).toBe(true);
    }
  });

  it('switches a feature only by a boolean, even in a config that skipped validation', () => {
    const raw = (features: Record<string, unknown>) => ({ features }) as unknown as AmetrasConfig;
    expect(isEnabled(raw({ newsletter: 'true' }), 'newsletter')).toBe(false);
    expect(isEnabled(raw({ newsletter: 1 }), 'newsletter')).toBe(false);
    expect(isEnabled(raw({ stock: 'false' }), 'stock')).toBe(true);
    expect(isEnabled(raw({ stock: false }), 'stock')).toBe(false);
  });
});

describe('defaultStoreKeyOf', () => {
  it('reads the store MÖVE answers stock for', () => {
    expect(defaultStoreKeyOf(ametrasConfig(live()))).toBe(10);
  });

  it('fails with the app name when no default store is set', () => {
    const config = ametrasConfig({
      ...live(),
      defaultStoreKey: undefined,
      features: { stock: false, customerCard: false, selectionOrders: false },
    });
    expect(() => defaultStoreKeyOf(config)).toThrow('@laioutr-app/ametras');
    expect(() => defaultStoreKeyOf(config)).toThrow(/"defaultStoreKey"/);
  });
});

describe('address lookup and newsletter settings', () => {
  it('names no default country and flags the newsletter with J on no channel, by default', () => {
    const config = ametrasConfig(live());
    expect(config.addressLookup).toEqual({});
    expect(config.newsletter).toEqual({ flag: 'J', channels: [] });
  });

  it("reads the retailer's default country, newsletter flag and channels", () => {
    const config = ametrasConfig({
      ...live(),
      addressLookup: { defaultCountry: 'AT' },
      newsletter: { flag: ' Y ', channels: [' EM', 'P'] },
    });
    expect(config.addressLookup).toEqual({ defaultCountry: 'AT' });
    expect(config.newsletter).toEqual({ flag: 'Y', channels: ['EM', 'P'] });
  });
});

describe('order handover settings', () => {
  it('books shipping costs at price code 1, picks up at L/1 and informs with type 1, by default', () => {
    const config = ametrasConfig(live());
    expect(config.shippingPriceCode).toBe('1');
    expect(config.pickupDispatch).toEqual({ code: 'L', number: 1 });
    expect(config.typeOfInformation).toBe('1');
    expect(config.shippingCostArticles).toBeUndefined();
    expect(config.discountArticle).toBeUndefined();
  });

  it("reads the retailer's articles, price codes, payment references, dispatch and mandatory fields", () => {
    const config = ametrasConfig({
      ...live(),
      shippingCostArticles: { freight: '9999999-90' },
      shippingPriceCode: ' 2 ',
      priceCodeByShippingMethod: { freight: '3' },
      discountArticle: '9999999-95',
      paymentReferences: { paypal: { prefix: 'RefNr ' }, klarna: { lastChars: 25 } },
      pickupDispatch: { code: ' H ', number: 7 },
      typeOfInformation: '2',
      mandatoryFields: { createCustomer: ['customer.dateOfBirth'], createSalesContractHeadExt01002: ['privatePhone'] },
      stores: [{ ...store(), dispatchCode: 'H', dispatchNumber: 501 }],
    });
    expect(config).toMatchObject({
      shippingCostArticles: { freight: '9999999-90' },
      shippingPriceCode: '2',
      priceCodeByShippingMethod: { freight: '3' },
      discountArticle: '9999999-95',
      paymentReferences: { paypal: { prefix: 'RefNr ' }, klarna: { lastChars: 25 } },
      pickupDispatch: { code: 'H', number: 7 },
      typeOfInformation: '2',
      mandatoryFields: { createCustomer: ['customer.dateOfBirth'], createSalesContractHeadExt01002: ['privatePhone'] },
    });
    expect(config.stores?.[0]).toMatchObject({ dispatchCode: 'H', dispatchNumber: 501 });
  });
});
