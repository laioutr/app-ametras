import type { AmetrasSettings } from '../settings';
import type { MoeveAccess } from './client';

type Given = Pick<AmetrasSettings, 'moeveUrl' | 'moeveCompanyId' | 'moeveUserName' | 'moeveHeaderName' | 'moeveHeaderValue'>;

const OF_THE_REQUEST = new Set(['content-type', 'content-length', 'host', 'soapaction']);

export const isSecureUrl = (url: string) => URL.canParse(url) && new URL(url).protocol === 'https:';

/** The header a gateway in front of MÖVE asks for; none where the settings name none. */
export function gatewayHeadersOf({
  moeveHeaderName,
  moeveHeaderValue,
}: Pick<Given, 'moeveHeaderName' | 'moeveHeaderValue'>): Record<string, string> | undefined {
  if (Boolean(moeveHeaderName) !== Boolean(moeveHeaderValue)) {
    throw new Error('The settings Gateway header and Gateway header value need each other: one of them is empty.');
  }
  if (!moeveHeaderName) return undefined;
  if (!/^[\w-]+$/.test(moeveHeaderName)) throw new Error('The setting Gateway header is not the name of a header.');
  if (OF_THE_REQUEST.has(moeveHeaderName.toLowerCase()))
    throw new Error('The setting Gateway header names a header each request has a value of its own for.');
  return { [moeveHeaderName]: moeveHeaderValue };
}

/** MÖVE's access from the settings, or a failure that names the setting that does not fit. */
export function moeveAccessOf(settings: Given): MoeveAccess {
  const { moeveUrl, moeveCompanyId, moeveUserName } = settings;
  // The names and addresses of buyers go there.
  if (!isSecureUrl(moeveUrl)) throw new Error('The setting MÖVE address must be an address that begins with https://.');
  if (!/^[1-9]\d{0,8}$/.test(moeveCompanyId)) throw new Error('The setting MÖVE company number must be a whole number.');
  return { url: moeveUrl, companyId: Number(moeveCompanyId), userName: moeveUserName, headers: gatewayHeadersOf(settings) };
}
