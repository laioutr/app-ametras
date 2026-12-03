import fetchItem from './fetchItem.json';
import fetchItemReservation from './fetchItemReservation.json';
import fetchItemStores from './fetchItemStores.json';
import fetchPositionsOfStock from './fetchPositionsOfStock.json';
import fetchStockInformationDebitHierarchy from './fetchStockInformationDebitHierarchy.json';
import fetchTenPositionsOfSalesContract002 from './fetchTenPositionsOfSalesContract002.json';
import fetchTenSalesContracts from './fetchTenSalesContracts.json';
import echo from './get_echo.json';

/** What `call` returns for the operation, plus the exceptions MÖVE would send with it. */
export interface MoeveFixture {
  output: unknown[];
  loopId?: string;
  exception?: { code: number; message?: string }[];
}

// Imported statically, so the fixtures are bundled with the server and nothing reads the file system at runtime.
export const moeveFixtures: Partial<Record<string, MoeveFixture>> = {
  fetchItem,
  fetchItemReservation,
  fetchItemStores,
  fetchPositionsOfStock,
  fetchStockInformationDebitHierarchy,
  fetchTenPositionsOfSalesContract002,
  fetchTenSalesContracts,
  get_echo: echo,
};
