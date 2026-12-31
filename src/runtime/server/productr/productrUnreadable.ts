import { ProductrError } from './productrError';

/** Productr answered, but not with what was asked for: perhaps because of this one record. */
export class ProductrUnreadable extends ProductrError {
  override name = 'ProductrUnreadable';
}
