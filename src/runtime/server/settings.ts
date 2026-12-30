/** The app's package name: its key in the runtime config and the owner of its tasks. */
export const AMETRAS_APP = '@laioutr/app-ametras';

/** The settings of `laioutr.manifest.json`, as the deployment hands them over. */
export interface AmetrasSettings {
  /** Where MÖVE's web service, or the gateway in front of it, answers. */
  moeveUrl: string;
  /** The number of the company the shop trades under. */
  moeveCompanyId: string;
  /** The user MÖVE opens a session for. */
  moeveUserName: string;
  /** A header the gateway in front of MÖVE asks for, such as `x-api-key`. */
  moeveHeaderName: string;
  moeveHeaderValue: string;
  /** A Productr API token issued for the connected system `ametras`. */
  productrToken: string;
  /** A token of Checkoutr's API for process systems; without one no orders are exchanged. */
  checkoutrToken: string;
}

/** What every task signs in with, as the form calls it. */
const ACCESS = {
  moeveUrl: 'MÖVE address',
  moeveCompanyId: 'MÖVE company number',
  moeveUserName: 'MÖVE user name',
  productrToken: 'Productr token',
} as const;
const ACCESS_NAMES = Object.keys(ACCESS) as (keyof typeof ACCESS)[];

const givenIn = (runtimeConfig: Record<string, unknown>) => (runtimeConfig[AMETRAS_APP] ?? {}) as Partial<AmetrasSettings>;

/** The app's settings as this deployment holds them, or a failure that names what is missing of the access. */
export function settingsOf(runtimeConfig: Record<string, unknown>): AmetrasSettings {
  const given = givenIn(runtimeConfig);
  const missing = ACCESS_NAMES.filter((name) => !given[name]);
  if (missing.length > 0) {
    throw new Error(
      `Not set: ${missing.map((name) => ACCESS[name]).join(', ')}. Fill it in under Configuration and deploy the environment.`
    );
  }
  return given as AmetrasSettings;
}
