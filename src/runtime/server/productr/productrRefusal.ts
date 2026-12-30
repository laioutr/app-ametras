import { ProductrError } from './productrError';

/** A write Productr did not take, in its own words: `slugs: slugTaken`. */
export class ProductrRefusal extends ProductrError {
  override name = 'ProductrRefusal';
  constructor(readonly reason: string) {
    super(`Productr refused a write (${reason}).`);
  }
}
