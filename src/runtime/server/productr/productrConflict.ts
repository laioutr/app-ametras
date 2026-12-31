import { ProductrError } from './productrError';

/** The record is not as it was read: changed or removed meanwhile. Read again, it can be written. */
export class ProductrConflict extends ProductrError {
  override name = 'ProductrConflict';
  constructor() {
    super('Someone changed the same record in Productr meanwhile. The next run takes it over.');
  }
}
