import type { AmetrasSettings } from '../settings';
import type { MoeveAccess } from './client';

type Given = Pick<AmetrasSettings, 'moeveUrl' | 'moeveCompanyId' | 'moeveUserName' | 'moeveHeaderName' | 'moeveHeaderValue'>;

/** MÖVE's access from the settings, or a failure that names the setting that does not fit. */
export function moeveAccessOf({ moeveUrl, moeveCompanyId, moeveUserName, moeveHeaderName, moeveHeaderValue }: Given): MoeveAccess {
  // The names and addresses of buyers go there.
  if (!URL.canParse(moeveUrl) || new URL(moeveUrl).protocol !== 'https:') {
    throw new Error('The setting MÖVE address must be an address that begins with https://.');
  }
  if (!/^[1-9]\d{0,8}$/.test(moeveCompanyId)) throw new Error('The setting MÖVE company number must be a whole number.');
  if (Boolean(moeveHeaderName) !== Boolean(moeveHeaderValue)) {
    throw new Error('The settings Gateway header and Gateway header value need each other: one of them is empty.');
  }
  if (moeveHeaderName && !/^[\w-]+$/.test(moeveHeaderName)) throw new Error('The setting Gateway header is not the name of a header.');
  return {
    url: moeveUrl,
    companyId: Number(moeveCompanyId),
    userName: moeveUserName,
    ...(moeveHeaderName && { headers: { [moeveHeaderName]: moeveHeaderValue } }),
  };
}
