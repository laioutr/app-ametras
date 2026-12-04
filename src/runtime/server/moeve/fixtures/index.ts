import changeNewsletterFlag from './changeNewsletterFlag.json';
import checkCoupon from './checkCoupon.json';
import checkCustomerCardId from './checkCustomerCardId.json';
import confirmationOfSampledSalesContract from './confirmationOfSampledSalesContract.json';
import createCoupon from './createCoupon.json';
import createCustomerCard from './createCustomerCard.json';
import createCustomerCard002 from './createCustomerCard002.json';
import createDateRequest from './createDateRequest.json';
import createPickUpTermination from './createPickUpTermination.json';
import createTermination from './createTermination.json';
import deletePositionOfSampledSalesContract from './deletePositionOfSampledSalesContract.json';
import fetchCustomerCoupons from './fetchCustomerCoupons.json';
import fetchItem from './fetchItem.json';
import fetchItemReservation from './fetchItemReservation.json';
import fetchItemStores from './fetchItemStores.json';
import fetchPositionsOfStock from './fetchPositionsOfStock.json';
import fetchPostCodes from './fetchPostCodes.json';
import fetchStockInformationDebitHierarchy from './fetchStockInformationDebitHierarchy.json';
import fetchStreets from './fetchStreets.json';
import fetchTenPositionsOfSalesContract002 from './fetchTenPositionsOfSalesContract002.json';
import fetchTenSalesContracts from './fetchTenSalesContracts.json';
import fetchTenSampledSalesContracts002 from './fetchTenSampledSalesContracts002.json';
import echo from './get_echo.json';

/** What `call` returns for the operation, plus the exceptions MÖVE would send with it. */
export interface MoeveFixture {
  output: unknown[];
  loopId?: string;
  exception?: { code: number; message?: string }[];
}

// Imported statically, so the fixtures are bundled with the server and nothing reads the file system at runtime.
export const moeveFixtures: Partial<Record<string, MoeveFixture>> = {
  changeNewsletterFlag,
  checkCoupon,
  checkCustomerCardId,
  confirmationOfSampledSalesContract,
  createCoupon,
  createCustomerCard,
  createCustomerCard002,
  createDateRequest,
  createPickUpTermination,
  createTermination,
  deletePositionOfSampledSalesContract,
  fetchCustomerCoupons,
  fetchItem,
  fetchItemReservation,
  fetchItemStores,
  fetchPositionsOfStock,
  fetchPostCodes,
  fetchStockInformationDebitHierarchy,
  fetchStreets,
  fetchTenPositionsOfSalesContract002,
  fetchTenSalesContracts,
  fetchTenSampledSalesContracts002,
  get_echo: echo,
};
