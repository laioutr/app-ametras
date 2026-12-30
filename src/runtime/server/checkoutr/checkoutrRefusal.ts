import { CheckoutrError } from './checkoutrError';

/** A write on one order Checkoutr did not take, in its own words: `line quantity`. */
export class CheckoutrRefusal extends CheckoutrError {
  override name = 'CheckoutrRefusal';
  constructor(readonly reason: string) {
    super(`Checkoutr refused a write (${reason}).`);
  }
}
