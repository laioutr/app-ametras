# Ametras MÖVE connector — design

Status: draft for review, 2026-12-03.

## Intent

A Laioutr app that connects any retailer running Ametras MÖVE (furniture and home retail ERP) to a Laioutr
storefront through Orchestr. It is a product, not a customer project: everything it does comes from Ametras'
documented interfaces, and everything that differs per retailer is configuration in `laioutr.manifest.json`.
Retailer-specific rules and data live in that retailer's own app (for Möbel Rogg: `app-moebelrogg`).

The target architecture has no commerce system between MÖVE and Laioutr. Checkoutr owns cart, payment and price
authority; Customr owns identity; Notifyr and Supportr cover mail and support. The connector supplies what only
MÖVE knows: master data, live stock, order tracking, appointments, customer card, coupons, and the order handover.

## Goals

- Cover every topic in Ametras' documentation (below), one Orchestr token per business operation.
- Canonical tokens wherever one exists, so standard Laioutr UI sections work unchanged; `ametras/…` tokens for
  generic MÖVE concepts that have no canonical home yet (a separate proposal takes those upstream).
- A client generated from Ametras' WSDL, so names and shapes never drift from the service.
- Fail-soft on data, fail-hard on configuration and security, per the repo rules.

## Non-goals

- Retailer-specific behaviour: store lists, code tables, field conventions a single retailer agreed with Ametras.
- UI. The connector ships no sections or blocks; storefronts use Laioutr UI or their own.
- Running the order flow itself. Checkoutr decides prices and collects payment; the connector hands the result over.

## Anti-goals

- A connector that only works with one retailer's WSDL variant.
- Silently losing an order: a failed handover must be visible, retried and never duplicated.
- Leaking MÖVE's fixed-width and code-table semantics into canonical shapes.

## Sources

| Document | Covers |
| --- | --- |
| Doku und Schnittstellen-Beschreibung MOEVE-Shop-WebServiceanbindung 5.6 (31.12.2025) | eMOEVE SOAP: 46 functions, error codes, field semantics ("Frontendlogik") |
| EXT_10.01 Anbindung eShop/eService | which functions a shop needs for checkout (eShop) and order tracking (eService); MSH* files |
| EXT_11.04 Produktdaten Artikelmanager (Dez 2021) | Artikelmanager SOAP v4: articles, prices, base data, suppliers, files |
| Stammdatenbereitstellung eShop | nightly MSH* CSV files over FTP |
| WSDL/XSD | Ametras: "develop against the WSDL; the documentation supports it". Names and structure come from here. |

Ametras states that mandatory fields vary per retailer and variant settings, and that the WSDL's "optional" markers
are to be ignored. Mandatory-field rules are therefore configuration, not code.

## Topics in the documentation

Latest variant per topic is used; superseded variants are listed so a retailer on an older MÖVE can map down.

| Topic | eMOEVE functions | Token (canonical unless `ametras/…`) |
| --- | --- | --- |
| Connectivity | `get_echo`, `FetchSessionId` | internal; health check |
| Live stock per variant and store | `FetchItem` | `ProductVariant.availability` resolver |
| Stock across stores (up to 30) | `FetchItemStores` | `StockLevel`/`StockLocation` via `ametras/stock/by-variant` |
| Incoming stock / purchase orders | `FetchPositionsOfStock` | `ametras/stock/incoming` |
| Reserved stock | `FetchItemReservation` | `ametras/stock/reservations` |
| Stock by debit hierarchy | `FetchStockInformationDebitHierarchy` | `ametras/stock/by-hierarchy` |
| Register customer | `CreateCustomer002` (← `CreateCustomer`) | `ecommerce/auth/register` |
| Login | `CheckCustomerLogin002`, `CheckMailLogin003` (← 002, base) | `ecommerce/auth/login`, `logout` |
| Current customer, update | `CheckCustomerLogin002`, `ChangeCustomer002` (← `ChangeCustomer`) | `ecommerce/customer/get-current`, `update` |
| Password | `FetchPassword`, `ChangePassword` | `ecommerce/auth/recover`, `ecommerce/customer/change-password` |
| Newsletter flag and channels | `ChangeNewsletterFlag` | `newsletter/subscribe` |
| Order list | `FetchTenSalesContracts` (← `FetchSalesContracts`) | `ecommerce/order/all` |
| Order detail | `FetchSalesContractHead` | `ecommerce/order/by-id`, `Order` resolvers |
| Order items with tracking | `FetchTenPositionsOfSalesContract002` (← base, `FetchPositionsOfSalesContract`) | `ecommerce/order/items`, `OrderItem` resolvers |
| Order item detail | `FetchPositionDetailOfSalesContract` | `OrderItem` detail resolver |
| Order handover (server-side) | `CreateSalesContractHeadExt01002` (← Ext01, base), `CreateAdressOfDelivery`, `CreateSalesContractPositionExt01` (← base), `CreateSalesContractPositionCatalog002` (← base), `SetMeansOfPayment`, `CheckSalesContractHead` | `ametras/order/submit` |
| Delivery appointment | `CreateDateRequest`, `CreateTermination` | `ametras/appointment/*` or canonical per proposal |
| Pickup appointment | `CreatePickUpTermination` | `ametras/appointment/*` or canonical per proposal |
| Customer card | `CheckCustomerCardId`, `CreateCustomerCard` | `ametras/customer-card/*` or canonical per proposal |
| Bonus / customer coupons | `FetchCustomerCoupons` | `ametras/coupon/*` or canonical per proposal |
| Coupon check and gift coupon | `CheckCoupon`, `CreateCoupon` | `ametras/coupon/*` or canonical per proposal |
| Selection order (Auswahlauftrag) | `FetchTenSampledSalesContracts002` (← base), `ConfirmationOfSampledSalesContract`, `DeletePositionOfSampledSalesContract` | `ametras/selection-order/*` (closest canonical: `b2b/quote/*`) |
| Address lookup | `FetchPostCodes`, `FetchStreets` | `ametras/address/postcodes`, `ametras/address/streets` |
| Master data: articles, prices, base data, suppliers, files | Artikelmanager `getArticles`, `getPrices`, `getBaseData`, `getSuppliers`, `getFile` | import into the PIM, see "Master data" |
| Master data: nightly files | `MSHARS`, `MSHART`, `MSHARM`, `MSHINF`, `MSHTXT`, `MSHSEA`, `MSHWGR`, `MSHLNR`, `MSHKDN`, `MSHKEY`, `MSHBEF`, `MSTBST` | see "Master data" |
| Code tables | "Frontendlogik": salutation, delivery type, payment terms, country, order and position status, place of dispatch, day-time code, floors | typed enums + manifest mappings |

Customer card, coupons and appointments wait for the canonical-types proposal written in parallel
(`docs/plans/2026-12-03-canonical-types-extension-design.md`). Until it is decided they are `ametras/…` tokens.

## Approaches considered (client)

1. **Generated from the WSDL (chosen).** A build-time generator reads the WSDL/XSD and emits TypeScript types and an
   operation table (element names, order, base types, list cardinality). A hand-written overlay per function adds
   what the WSDL lacks: lengths, decimals and the fixed-width layout of the "Dummy" fields. Ametras recommends
   exactly this, and a new WSDL becomes a regenerate-and-diff.
2. Declarative specs transcribed from the documentation tables. Rejected: the PDF tables are the less authoritative
   source, 86 pages of manual transcription, and drift from the live service is invisible.
3. A runtime SOAP library (`soap` on npm) parsing the WSDL at start. Rejected: heavy, Node-only, the WSDL would ship
   with the app, and types would be `any`.

The generator's input is Ametras' standard WSDL for 5.6. Until Ametras supplies it, a retailer's live WSDL stands in;
it lacks `CheckCustomerLogin002`, `CheckMailLogin003`, `CreateCustomer002` and `ChangeCustomer002`. Those four are
typed by hand from the documentation and marked as such until the standard WSDL arrives.

## Client design

- **Transport.** `fetch` with a SOAP 1.1 envelope in namespace `http://server.soap.moeve.ametras.com/`; XML through
  `fast-xml-parser`. No Node-only APIs, so it runs wherever Nitro runs.
- **Envelope.** Every call carries `session` (`companyId`, `dialogName`, `sessionId` where the function needs one,
  `loopId` for paging) and returns `exception[10]`. Any entry in `exception` becomes an `AmetrasError` with code,
  message and function name; the documented codes are typed.
- **Paging.** `LoopId` pages of 50 are drained by an iterator with a page cap; positions end at `*LAST`.
- **Codec.** Money: MÖVE sends minor units by default (`10000` = 100.00); a manifest flag covers retailers whose
  service is configured for decimal points. Dates `YYYYMMDD` → ISO date; approximate dates `YYYY00KW` → calendar week
  with precision; times `HHMMSS`. Fixed-width sub-fields are encoded and decoded from the overlay, with length checks.
- **Sessions.** `FetchSessionId` is called where the documentation requires a session id, cached per request.
- **Errors.** Network and timeout errors carry endpoint and function; data errors cost the record, not the request.

## Master data

The documentation offers two channels: the Artikelmanager (pull, `changesSince`, paging up to 500) and nightly MSH*
CSV files pushed by FTP. A connector cannot receive an FTP push, so the Artikelmanager is the supported channel and
the CSV files are out of scope unless a retailer has no Artikelmanager licence.

**Decided (Marcel, 2026-12-03):** the app assumes that everything is read through the canonical data model.
Product data reaches the storefront headless from Laioutr's own backend: this Ametras app writes MÖVE master data
into Laioutr's PIM product, which is built on Contentr, and the PIM serves `Product`, `ProductVariant` and `Category`
canonically. For Möbel Rogg the PIM is preferred over plain Contentr. On the read path this app therefore serves no
product queries. It adds what only MÖVE knows live (stock, orders, appointments, customer card, coupons) to the
entities the PIM delivers.

Consequences:

- Writing into the PIM is a later phase of this app, planned once the PIM's write API is known. The client and codec
  are built for it from the start: they live in a module that imports nothing from Nuxt, so a job can run them.
- The connector's resolvers receive the PIM's variant ids. To ask MÖVE they need the MÖVE article id
  (`articleNumber` 7 digits + `articleVersion` 2 digits, written `1234567-01`). The import must therefore either use it
  as the variant id or carry it in a field the resolver can read. Until that is settled, the resolvers parse the
  variant id and skip, with a warning, any id that is not a MÖVE article id.

The alternative of reading products through from the Artikelmanager on every cache miss was rejected: it puts a SOAP
round trip on the product page.

## Order handover

`ametras/order/submit` takes a finished Checkoutr order and runs the documented sequence: head, delivery address,
positions (listed and catalogue), means of payment, then the optional `CheckSalesContractHead`. MÖVE has no
transaction, so:

- the external order number goes into the documented field and keys the handover's stored state, which also holds a
  hash of the order, so a retry with a changed order is refused;
- each step's result is persisted so a retry resumes rather than restarts;
- MÖVE offers no reliable way to ask whether a write already happened, so the handover does not check before a retry.
  Before each call MÖVE cannot detect a second time (customer, head, delivery address, means of payment, coupon) it
  stores an in-flight mark. The mark is cleared only when MÖVE refused in an answer that could carry output and carried
  none, which shows nothing was written. Every other failure keeps it, and the next retry stops until a person
  reconciles the record in MÖVE with the stored state;
- a handover that fails after its retries is reported, never dropped.

Cancellation and returns have no function in the documentation.

An Orchestr action is callable by any visitor, so the handover cannot be a public action that takes an order as
input: that would let anyone write orders into MÖVE. It is built as a server-side function first. How Checkoutr
triggers it (a signed server-to-server call, or an action that takes only a Checkoutr order id and reads the order
from Checkoutr) is settled with Checkoutr's contract.

## Configuration (`laioutr.manifest.json`)

| Field | Type |
| --- | --- |
| `endpoint` (eMOEVE URL), `artikelmanagerEndpoint` | text |
| `companyId`, `dialogName`, `defaultStoreKey` | number, text, number |
| gateway credentials (headers; mTLS is not supported in the first release) | secret |
| `amountsWithDecimalPoint` | checkbox |
| `features` (which function groups the retailer licenses) | json |
| `mandatoryFields` per function | json |
| `codeMappings` (salutation, country, delivery type, payment, store) | json |

### Parity with the existing integration

One retailer runs MÖVE today through a custom integration (a middleware plus Shopware plugins). Every business rule
it hard-codes is a setting here, so that retailer reaches the same behaviour through configuration alone:

| Rule in the existing integration | Setting |
| --- | --- |
| Session user for `fetchSessionId` | `userName` |
| Company, store, dialog name | `companyId`, `defaultStoreKey`, `dialogName` |
| Salutation, country, means of payment, delivery code, type-of-delivery key | `codeMappings.*` |
| Position `priceCode`, `planningCode`, `code1` | `codeMappings.position`, `priceCodeByShippingMethod` |
| Shipping-cost article per shipping method, price code 1 | `shippingCostArticles`, `shippingPriceCode` |
| Promotion and credit article | `discountArticle` |
| PayPal and Klarna reference in `additionalInformation` | `paymentReferences` |
| Place of dispatch for pickups (default L/1, per pickup location) | `pickupDispatch`, `stores[].dispatchCode/dispatchNumber` |
| Head delivery week from the largest lead time | `items[].leadTimeDays` (input), computed |
| Per-store safety stock, warehouse/showroom letter | `stores[].safetyStock`, `stores[].storehouseLocationCode`, `stores[].kind` |
| Order-block codes K/V | `orderBlockCodes` |
| Handling time per delivery type | not carried over: MÖVE's live stock names no delivery type to apply it to |
| Order and position status mapping and labels | `codeMappings.orderStatus/positionStatus/statusLabels` |
| Sign of the open amount | `outstandingSign` |
| Kitchen stores, internal suppliers, skipped asset code T | `scheduling.kitchenStoreKeys/skipSupplierNumbers/skipAssetCodes` |
| Scheduling only when the whole order is ready | `scheduling.scope: 'order'` |
| Day-time codes G/V/N | `codeMappings.dayTime` |
| Pickup address and hours per delivery code + place of dispatch | `stores[].dispatchKeys`, `address`, `openingHours` |
| Customer card variant, medium D/P, origin S | `customerCard` |
| Coupon type and status codes | `codeMappings.couponType/couponStatus` |

Deliberately not reproduced:

- **Customer lookup with today's date as the password** (`checkMailLogin`, `checkCustomerLogin`). It reads a customer
  and their card balance without a credential. Identity comes from the identity open question instead.
- **Shopware order states and the status write-back** (`ready_for_erp`, `to_check`, cron, lock file). The storefront
  reads order status live from MÖVE.
- **Writing the sales contract number back to Klarna.** That belongs to the checkout's hand-off, not to a setting.

Master-data rules (active flag, tax rate, text and property names, category root, price timelines, media categories)
and the CSV stock fallback are configuration of the later master-data phase.

The Cockpit's connection test accepts only HTTPS hostnames, so it can reach a gateway but not a bare MÖVE address.

## Caching

Live stock seconds; order list and detail short (minutes) and per customer; base data and suppliers a day; articles
and prices per the chosen master-data shape. Mutations are never cached.

## Testing

Codec and overlay as pure suites. Handlers against recorded fixtures shaped from the WSDL and documentation examples,
with `fetch` mocked at the transport. No live calls in CI. A generator test fails when the WSDL changes shape.

## Open questions

1. Writing master data into the PIM: which write API, where the job runs, and whether the variant id is the MÖVE
   article id.
2. Identity: does the connector implement canonical `auth/*` and `customer/*` against MÖVE, or does Customr own login
   and the connector only resolves the MÖVE customer record by customer number?
3. Package name and namespace (`@laioutr-app/ametras`, `@laioutr/app-ametras`, or `@laioutr-org/ametras__…`).
4. Can we obtain Ametras' standard 5.6 WSDL/XSD and the MSHKEY description?
5. Where is the handover state persisted (Nitro storage driver, Checkoutr, a queue)?
6. How does Checkoutr trigger the handover?

## Left to the builder

Generator implementation, file layout under `src/runtime/server/`, fixture format, retry back-off, and the exact
cache TTLs within the ranges above.
