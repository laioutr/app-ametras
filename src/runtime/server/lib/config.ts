import type { AmetrasCodeMappings, AmetrasFeature, AmetrasStore } from '../../shared/config';
import type { MoeveClient } from '../moeve';
import { name } from '../../../../package.json';
import { assertLiveConnection, parseGatewayHeaders } from '../../shared/config';
import { createMoeveClient } from '../moeve';

/** The app's settings as the server reads them: validated, with secrets parsed, and frozen so no request can change them for the next. */
export interface AmetrasConfig {
  readonly endpoint: string;
  readonly companyId: number;
  readonly dialogName: string;
  readonly userName: string;
  readonly defaultStoreKey?: number;
  readonly currency: string;
  readonly amountsWithDecimalPoint: boolean;
  readonly gatewayHeaders?: Readonly<Record<string, string>>;
  readonly features?: Readonly<Partial<Record<AmetrasFeature, boolean>>>;
  readonly mandatoryFields?: Readonly<Record<string, readonly string[]>>;
  readonly codeMappings?: DeepReadonly<AmetrasCodeMappings>;
  readonly stores?: readonly DeepReadonly<AmetrasStore>[];
  readonly transport: 'live' | 'fixtures';
  readonly timeoutMs: number;
}

type DeepReadonly<T> = { readonly [K in keyof T]: T[K] extends object ? DeepReadonly<T[K]> : T[K] };

const configError = (message: string) => new Error(`${name}: ${message}`);

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
};

// A JSON copy detaches the nested settings from the runtime config object, whatever proxy Nuxt wraps it in.
const copyOf = <T>(value: unknown): T | undefined => (value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as T));

const read = (raw: unknown): AmetrasConfig => {
  if (!raw || typeof raw !== 'object') throw configError('the runtime config "ametras" is missing; is the module installed?');
  const options = raw as Record<string, unknown>;

  const { transport, timeoutMs, currency, companyId, dialogName } = options;
  if (transport !== 'live' && transport !== 'fixtures') throw configError(`the option "transport" must be "live" or "fixtures".`);
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw configError('the option "timeoutMs" must be a positive number of milliseconds.');
  }
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency))
    throw configError('the option "currency" must be an ISO 4217 code such as "EUR".');
  if (companyId !== undefined && (typeof companyId !== 'number' || !Number.isSafeInteger(companyId) || companyId <= 0)) {
    throw configError('the option "companyId" must be a positive integer.');
  }
  if (typeof dialogName !== 'string' || !dialogName) throw configError('the option "dialogName" must be set.');

  const endpoint = typeof options.endpoint === 'string' ? options.endpoint : '';
  const userName = typeof options.userName === 'string' ? options.userName : '';
  assertLiveConnection({ appName: name, transport, endpoint, companyId, userName, isBuilderPrepare: false });

  let gatewayHeaders: Record<string, string> | undefined;
  try {
    gatewayHeaders = parseGatewayHeaders(options.gatewayHeaders);
  } catch (error) {
    throw configError((error as Error).message);
  }

  return deepFreeze({
    endpoint,
    companyId: companyId ?? 0,
    dialogName,
    userName,
    defaultStoreKey: typeof options.defaultStoreKey === 'number' ? options.defaultStoreKey : undefined,
    currency,
    amountsWithDecimalPoint: options.amountsWithDecimalPoint === true,
    gatewayHeaders,
    features: copyOf(options.features),
    mandatoryFields: copyOf(options.mandatoryFields),
    codeMappings: copyOf(options.codeMappings),
    stores: copyOf(options.stores),
    transport,
    timeoutMs,
  });
};

const configs = new WeakMap<object, AmetrasConfig>();

/** Reads `useRuntimeConfig().ametras`; Nitro hands out the same object for the life of the process, so it is validated once. */
export const ametrasConfig = (raw: unknown): AmetrasConfig => {
  if (!raw || typeof raw !== 'object') return read(raw);
  let config = configs.get(raw);
  if (!config) {
    config = read(raw);
    configs.set(raw, config);
  }
  return config;
};

export const isEnabled = (config: AmetrasConfig, feature: AmetrasFeature): boolean => config.features?.[feature] !== false;

/**
 * A new client per request: the client keeps the MÖVE session it signed in with, and a fresh one per request means an
 * expired session never outlives the request that met it.
 */
export const moeveClientOf = (config: AmetrasConfig): MoeveClient =>
  createMoeveClient({
    endpoint: config.endpoint,
    companyId: config.companyId,
    dialogName: config.dialogName,
    userName: config.userName,
    headers: config.gatewayHeaders && { ...config.gatewayHeaders },
    timeoutMs: config.timeoutMs,
    transport: config.transport,
  });
