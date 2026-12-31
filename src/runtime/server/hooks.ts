import type { MapOrder } from './orders/handOverOrders';
import type { MapProduct } from './products/syncProducts';

export type { Order } from './checkoutr/client';
export type { MapOrder } from './orders/handOverOrders';
export type { SalesContract } from './orders/salesContract';
export type { ProductRow } from './products/articleRow';
export type { MapProduct } from './products/syncProducts';

declare module 'nitropack' {
  interface NitroRuntimeHooks {
    /** One order before it goes to MÖVE: change `contract` in place. */
    'ametras:order': MapOrder;
    /** One article before it goes to Productr: change `row` in place. */
    'ametras:product': MapProduct;
  }
}
