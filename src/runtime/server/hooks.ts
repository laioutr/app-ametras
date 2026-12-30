import type { MapOrder } from './orders/handOverOrders';

export type { Order } from './checkoutr/client';
export type { MapOrder } from './orders/handOverOrders';
export type { SalesContract } from './orders/salesContract';

declare module 'nitropack' {
  interface NitroRuntimeHooks {
    /** One order before it goes to MÖVE: change `contract` in place. */
    'ametras:order': MapOrder;
  }
}
