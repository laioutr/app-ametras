import { describe, expect, it } from 'vitest';
import { assertLiveConnection, parseGatewayHeaders } from './config';

describe('parseGatewayHeaders', () => {
  it('reads the JSON object a secret field delivers', () => {
    expect(parseGatewayHeaders('{"x-api-key":"abc"}')).toEqual({ 'x-api-key': 'abc' });
  });

  it('passes an object through and treats an empty value as none', () => {
    expect(parseGatewayHeaders({ a: 'b' })).toEqual({ a: 'b' });
    expect(parseGatewayHeaders(undefined)).toBeUndefined();
    expect(parseGatewayHeaders('  ')).toBeUndefined();
  });

  it('refuses anything that is not an object of text values', () => {
    expect(() => parseGatewayHeaders('not json')).toThrow(/gatewayHeaders/);
    expect(() => parseGatewayHeaders('["a"]')).toThrow(/gatewayHeaders/);
    expect(() => parseGatewayHeaders({ a: 1 })).toThrow(/gatewayHeaders/);
  });
});

describe('assertLiveConnection', () => {
  const live = {
    appName: '@laioutr-app/ametras',
    transport: 'live' as const,
    endpoint: 'https://gateway.example',
    companyId: 1,
    userName: 'WEBSHOP',
    isBuilderPrepare: false,
  };

  it('accepts a complete live connection', () => {
    expect(() => assertLiveConnection(live)).not.toThrow();
  });

  it('names the option and the app when the endpoint is missing', () => {
    expect(() => assertLiveConnection({ ...live, endpoint: undefined })).toThrow(/@laioutr-app\/ametras.*"endpoint"/);
    expect(() => assertLiveConnection({ ...live, endpoint: '' })).toThrow(/"endpoint"/);
  });

  it('names the option and the app when the company id is missing, 0 included', () => {
    expect(() => assertLiveConnection({ ...live, companyId: undefined })).toThrow(/@laioutr-app\/ametras.*"companyId"/);
    expect(() => assertLiveConnection({ ...live, companyId: 0 })).toThrow(/"companyId"/);
  });

  it('names the option and the app when the user name is missing', () => {
    expect(() => assertLiveConnection({ ...live, userName: undefined })).toThrow(/@laioutr-app\/ametras.*"userName"/);
    expect(() => assertLiveConnection({ ...live, userName: '' })).toThrow(/"userName"/);
  });

  it('asks for nothing under fixtures', () => {
    expect(() =>
      assertLiveConnection({ ...live, transport: 'fixtures', endpoint: undefined, companyId: undefined, userName: undefined })
    ).not.toThrow();
  });

  it('lets only the module builder boot the package without a connection', () => {
    expect(() =>
      assertLiveConnection({ ...live, endpoint: undefined, companyId: undefined, userName: undefined, isBuilderPrepare: true })
    ).not.toThrow();
    expect(() => assertLiveConnection({ ...live, endpoint: undefined, isBuilderPrepare: false })).toThrow();
  });
});
