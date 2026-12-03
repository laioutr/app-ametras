import { describe, expect, it } from 'vitest';
import { parseGatewayHeaders } from './config';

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
