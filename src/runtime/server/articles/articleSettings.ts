import type { AmetrasSettings } from '../settings';
import type { ArticleAccess } from './articleService';
import { gatewayHeadersOf, isSecureUrl } from '../moeve/access';

/** The largest number MÖVE's article service takes for a company or a store. */
const SHORT = 32_767;

/** The access to MÖVE's article service, or undefined while the settings name none. */
export function articleAccessOf(settings: AmetrasSettings): ArticleAccess | undefined {
  const { moeveArticlesUrl, moeveCompanyId, moeveStore } = settings;
  if (!moeveArticlesUrl) return undefined;
  if (!isSecureUrl(moeveArticlesUrl)) throw new Error('The setting Article service address must be an address that begins with https://.');
  const numberOf = (label: string, value: string) => {
    if (!/^\d{1,5}$/.test(value.trim()) || Number(value) > SHORT) {
      throw new Error(`The setting ${label} must be a whole number up to ${SHORT}, as MÖVE's articles are read for it.`);
    }
    return Number(value);
  };
  return {
    url: moeveArticlesUrl,
    companyId: numberOf('MÖVE company number', moeveCompanyId),
    storeId: numberOf('Store', moeveStore),
    headers: gatewayHeadersOf(settings),
  };
}
