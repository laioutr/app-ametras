import { MoeveError } from './moeveError';

/** MÖVE is there and could not carry out this one request. */
export class MoeveFault extends MoeveError {
  override name = 'MoeveFault';
}
