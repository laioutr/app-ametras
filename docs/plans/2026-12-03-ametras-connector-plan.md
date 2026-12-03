# Ametras MÖVE connector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A generic Laioutr app that reads MÖVE live data (stock, orders, appointments, customer card, coupons,
selection orders, address lookup) into the canonical data model, through a client generated from Ametras' WSDL.

**Architecture:** A framework-free `moeve/` core (generated operation table, codec, SOAP transport, client) that both
this app and the later PIM import use; a thin Orchestr layer (`defineAmetras` middleware, tokens, handlers) on top.
Product data comes from Laioutr's PIM; this app only adds components and links to the entities the PIM delivers.

**Tech Stack:** Nuxt 3.16 module, `@laioutr-core/kit` `registerLaioutrApp`, Orchestr, `zod/v4`, `fast-xml-parser`,
Vitest (plain `defineConfig`).

**Spec:** `docs/plans/2026-12-03-ametras-connector-design.md`

## Global Constraints

- Package `@laioutr-app/ametras` (working name, open question 3); token namespace `ametras/…`; owned paths under `/app-ametras/`.
- Framework versions as `app-moebelrogg`: `nuxt`/`@nuxt/kit`/`@nuxt/schema` 3.16.2, `zod` 3.25.61, `@laioutr-core/core-types`, `frontend-core`, `orchestr`, `devtools` ^0.81.1, `@laioutr-core/canonical-types` ^0.43.0, `vitest` 3.2.7, `vue-tsc` 3.3.14, `typescript` 5.9.3, `@nuxt/module-builder` 1.0.3, `@nuxt/test-utils` 3.23.0.
- Nothing under `src/runtime/server/moeve/` imports from `#imports`, `h3`, `nitropack` or Nuxt.
- Money is `{ amount, currency }`, `amount` in cents, `currency` ISO 4217 from module option `currency` (default `EUR`).
- No Ametras or customer document, WSDL or endpoint in the repo or in fixtures. The generator takes the WSDL path as an argument; fixtures are synthetic.
- Comments explain why; no references to design docs in code (repo `CLAUDE.md`).
- A component or link this app adds to a canonical entity is named `ametras<Name>` / `ametras/<entity>/<name>`.
- Variant id = MÖVE article id `NNNNNNN-NN` (7-digit item number, 2-digit version); anything else is skipped with a warning naming the id.
- Every per-visitor handler (orders, card, coupons, selection orders) has no `cache` block.

## Review Focus

1. **MÖVE reports "nothing found" as an exception** (`0018`, `0317`, `1411`, `1798`, `2536`): expected empty result, not an error. Test in Task 4.
2. **Gateway returns HTML or a non-200** (proxy error page): expected `AmetrasTransportError` naming function and HTTP status; resolvers drop only the affected ids. Tests in Tasks 4 and 6.
3. **Amount with a decimal point while `amountsWithDecimalPoint` is off** (or the reverse): expected a thrown, attributed error, never a price off by 100. Test in Task 3.
4. **Text MÖVE cannot store** (Polish, Czech letters, emoji; MÖVE runs on CCSID 1141): expected transliteration to Latin-1, `?` for the rest, before any write. Test in Task 3.
5. **Over-long input** for a fixed-length field (street > 30 chars): expected a validation error naming field and limit before the call, never silent truncation of an address. Test in Task 3.

---

### Task 1: Package setup

**Files:**
- Modify: `package.json`, `src/module.ts`, `.changeset/` (one entry), `README.md`
- Create: `vitest.config.ts`, `laioutr.manifest.json`, `src/manifest.test.ts`
- Delete: `src/runtime/app/sections/`, `src/runtime/app/blocks/` (the connector ships no UI)

**Interfaces:**
- Produces: `ModuleOptions` in `src/module.ts`:
  `{ endpoint: string; companyId: number; dialogName: string; defaultStoreKey: number; currency: string; amountsWithDecimalPoint: boolean; gatewayHeaders?: Record<string, string>; features?: Partial<Record<AmetrasFeature, boolean>>; mandatoryFields?: Record<string, string[]>; codeMappings?: AmetrasCodeMappings; stores?: AmetrasStore[]; transport: 'live' | 'fixtures'; timeoutMs: number }`
  with `AmetrasFeature = 'stock' | 'orders' | 'appointments' | 'customerCard' | 'coupons' | 'selectionOrders' | 'addressLookup' | 'newsletter'`.
  All of it in `RuntimeConfigModulePrivate`; nothing public. Defaults: `currency: 'EUR'`, `amountsWithDecimalPoint: false`, `transport: 'live'`, `timeoutMs: 8000`, `dialogName: 'Laioutr'`.

- [ ] **Step 1:** Rename to `@laioutr-app/ametras`, align versions (Global Constraints), add dependency `fast-xml-parser` (latest), add `laioutr.manifest.json` to `files`, drop the `@laioutr-app/ui` install and the sections/blocks registration.
- [ ] **Step 2: Write the manifest test** `src/manifest.test.ts` as the app-settings reference: `validateAppManifest(manifest)` equals `[]`; every field name is a `keyof ModuleOptions` (`Record<keyof ModuleOptions, true>` literal); secrets are exactly `['gatewayHeaders']` (a `json` field with `secret: true`).
- [ ] **Step 3: Run** `pnpm vitest run src/manifest.test.ts` → FAIL (no manifest).
- [ ] **Step 4: Write `laioutr.manifest.json`**: `menu.label` "Ametras MÖVE"; section "Connection" (`endpoint` text required, `companyId` number required, `dialogName` text, `defaultStoreKey` number required, `currency` text, `amountsWithDecimalPoint` checkbox, `gatewayHeaders` json secret, `timeoutMs` number); section "Retailer setup" (`features`, `mandatoryFields`, `codeMappings`, `stores` as json, each with a description of its shape). No `test` block: MÖVE has no HTTPS GET that changes nothing.
- [ ] **Step 5: Module setup** fails hard when `transport === 'live'` and `endpoint` or `companyId` is missing, with an error naming the option and the app.
- [ ] **Step 6:** `vitest.config.ts` plain `defineConfig`, include `src/**/*.test.ts` and `scripts/**/*.test.ts`. Run `pnpm dev:prepare && pnpm vitest run` → PASS.
- [ ] **Step 7: Commit** `chore: set up the Ametras connector package`.

### Task 2: WSDL generator

**Files:**
- Create: `scripts/generate-moeve-client.ts`, `scripts/generate-moeve-client.test.ts`, `scripts/fixtures/mini.wsdl`, `scripts/fixtures/mini.xsd` (synthetic: `get_echo`, one rpc operation `fetchThing` with wrapper, input, output list, session, exception)
- Create (generated, committed): `src/runtime/server/moeve/generated/operations.ts`, `src/runtime/server/moeve/generated/types.ts`
- Create: `src/runtime/server/moeve/documented-operations.ts`

**Interfaces:**
- Produces: `generateMoeveClient(wsdlPath: string): { operations: string; types: string }` (file contents).
- Produces in `operations.ts`: `export const moeveOperations = { fetchItem: { inPart: 'fetchItem_in', outPart: 'fetchItem_out', wrapper: 'fetchItem', input: 'inputFetchItem', output: 'outputFetchItem', outputIsList: true, source: 'wsdl' }, … } as const` and `type MoeveOperation = keyof typeof moeveOperations`.
- Produces in `types.ts`: one interface per complex type, fields camelCase as in the XSD; `xs:int` → `number`, `xs:decimal` → `string` (decoded by the codec, never by `Number`), `xs:string` → `string`, `maxOccurs="unbounded"` → array, `minOccurs="0"` → optional. Plus `MoeveInput<Op>` and `MoeveOutput<Op>` mapped types.
- `documented-operations.ts` adds `checkCustomerLogin002`, `checkMailLogin003`, `createCustomer002`, `changeCustomer002` in the same shape with `source: 'documentation'`, field names lower-camel of the documentation's names, each marked unverified in one comment.

- [ ] **Step 1: Failing test**: generating from `mini.wsdl` yields `moeveOperations.fetchThing` equal to `{ inPart: 'fetchThing_in', outPart: 'fetchThing_out', wrapper: 'fetchThing', input: 'inputFetchThing', output: 'outputFetchThing', outputIsList: true, source: 'wsdl' }`; `get_echo` is `{ inPart: 'echo_in', outPart: 'echo_out', scalar: true, source: 'wsdl' }`; `types` contains `amount?: string` for an `xs:decimal minOccurs="0"`.
- [ ] **Step 2: Run** `pnpm vitest run scripts/generate-moeve-client.test.ts` → FAIL.
- [ ] **Step 3: Implement** with `fast-xml-parser` over WSDL messages, portType and the imported XSD; output sorted by name so a regenerate diffs cleanly; header line `// Generated by scripts/generate-moeve-client.ts. Do not edit.`
- [ ] **Step 4: Run** → PASS. Add script `"generate:moeve": "tsx scripts/generate-moeve-client.ts"` (args: WSDL path, out dir).
- [ ] **Step 5: Generate** from the newest available WSDL (path supplied locally, outside the repo); commit only the output.
- [ ] **Step 6: Commit** `feat: generate the MÖVE operation table from the WSDL`.

### Task 3: Codec

**Files:**
- Create: `src/runtime/server/moeve/codec.ts`, `src/runtime/server/moeve/codec.test.ts`, `src/runtime/server/moeve/layouts.ts`

**Interfaces:**
- Produces:
  - `moneyFromMoeve(raw: string | undefined, opts: CodecOptions): Money | undefined`
  - `moneyToMoeve(money: Money, opts: CodecOptions): string`
  - `quantityFromMoeve(raw: string | undefined, decimals: number, opts: CodecOptions): number | undefined`
  - `dateFromMoeve(raw: number | string | undefined): string | undefined` (ISO `YYYY-MM-DD`; `0` and empty → `undefined`)
  - `approximateDateFromMoeve(raw): { year: number; week: number } | undefined` for `YYYY00KW`
  - `timeFromMoeve(raw): string | undefined` (`HH:MM:SS`)
  - `dateToMoeve(iso: string): number`
  - `toMoeveText(value: string): string` (CCSID 1141 safe)
  - `checkLength(field: string, value: string, max: number): void` throws `AmetrasValidationError`
  - `encodeFixed(layout: FixedLayout, values: Record<string, string | number>): string`, `decodeFixed(layout, raw): Record<string, string>`
  - `type FixedLayout = readonly { name: string; from: number; to: number; type: 'A' | 'N' }[]` (positions 1-based, inclusive, as the documentation counts)
  - `CodecOptions = { currency: string; amountsWithDecimalPoint: boolean }`
- `layouts.ts` holds the documented Dummy layouts as `FixedLayout` constants: `setMeansOfPaymentDummy` (55–89 external order number, 91–99 agreed deposit, 100–107 deposit date, 120–155 Klarna reservation, 156 Klarna payment term, 160 NFV flag, 161 welcome mail J/N, 162 overwrite ZB J/N, 163–169 CHF rate, 170–179 paid CHF), `createCustomerDummy` (21–22 customer type, 23–32 tax no. 2, 33–40 tax no. 3, 41 guest J/N), `createSalesContractPositionExt01Dummy` (3–4 discount type, 5–11 set main item no., 12–13 set main version, 14 set occurrence, 15–16 set item count, 17–21 text block, 22 delivery flag, 23 article definition, 24–32 shipping costs), `changeNewsletterFlagDummy` (ten 2-char channels 1–20), `changeCustomerDummy` (1–2 customer type).

- [ ] **Step 1: Failing tests** with the documentation's values: `moneyFromMoeve('10000', { currency: 'EUR', amountsWithDecimalPoint: false })` → `{ amount: 10000, currency: 'EUR' }`; same with `'100.00'` and flag on → `{ amount: 10000, … }`; `'100.00'` with flag off throws `AmetrasValidationError` naming the flag; `dateFromMoeve(20251231)` → `'2025-12-31'`, `dateFromMoeve(0)` → `undefined`; `approximateDateFromMoeve(20250052)` → `{ year: 2025, week: 52 }`; `timeFromMoeve('083000')` → `'08:30:00'`; `toMoeveText('Łódź ™')` → `'Lodz TM'`; `toMoeveText('😀')` → `'?'`; `checkLength('street', 'x'.repeat(31), 30)` throws with `street` and `30` in the message; `decodeFixed(setMeansOfPaymentDummy, encodeFixed(setMeansOfPaymentDummy, { externalOrderNumber: 'LA-1001' }))` round-trips, and the encoded string has `'LA-1001'` starting at index 54.
- [ ] **Step 2: Run** `pnpm vitest run src/runtime/server/moeve/codec.test.ts` → FAIL.
- [ ] **Step 3: Implement**. Amounts parse as strings into integers, never through floating point. `toMoeveText`: explicit map for letters outside Latin-1 (the set in the test plus Polish, Czech, Hungarian, `œ`, `ĳ`), then NFKD strip for the rest of Latin, `?` for anything left outside CCSID 1141.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: add the MÖVE codec`.

### Task 4: SOAP transport and client

**Files:**
- Create: `src/runtime/server/moeve/errors.ts`, `src/runtime/server/moeve/envelope.ts`, `src/runtime/server/moeve/client.ts`, `src/runtime/server/moeve/fixtures-transport.ts`, `src/runtime/server/moeve/client.test.ts`, `src/runtime/server/moeve/index.ts`

**Interfaces:**
- Consumes: `moeveOperations`, `MoeveInput`, `MoeveOutput` (Task 2).
- Produces:
  - `class AmetrasError extends Error { operation; code: number; messages: { code: number; message: string }[] }`, `class AmetrasTransportError extends Error { operation; status?: number }`, `class AmetrasValidationError extends Error { field }`
  - `NO_DATA_CODES = new Set([18, 317, 1411, 1798, 2536])`; `AUTH_CODES = { customerMissing: 7001, wrongPassword: 7002, accessDenied: 7017 }`
  - `createMoeveClient(config: MoeveClientConfig): MoeveClient` where `MoeveClientConfig = { endpoint: string; companyId: number; dialogName: string; headers?: Record<string, string>; timeoutMs: number; transport: 'live' | 'fixtures' }`
  - `MoeveClient.call<Op extends MoeveOperation>(op: Op, input: MoeveInput<Op>, opts?: { sessionId?: boolean; loopId?: string }): Promise<{ output: MoeveOutput<Op>[]; loopId?: string }>` — an exception in `NO_DATA_CODES` returns `{ output: [] }`; any other throws `AmetrasError`.
  - `MoeveClient.all<Op>(op, input, opts?: { maxPages?: number }): Promise<MoeveOutput<Op>[]>` — follows `loopId` until empty or `*LAST`, default `maxPages` 20, warns when the cap cuts it.
  - `MoeveClient.echo(text: string): Promise<string>`
  - `MoeveClient.sessionId(): Promise<string>` — `fetchSessionId` once per client instance.
- Envelope: rpc/literal, `<ser:{op}><{inPart}><input{Op}>…</input{Op}><session><companyId/><dialogName/>[<sessionId/>][<loopId/>]</session></{inPart}></ser:{op}>`, namespace `http://server.soap.moeve.ametras.com/`, `Content-Type: text/xml; charset=utf-8`, `SOAPAction: ""`.

**Configuration:** `userName` (text, required for live transport): the user `fetchSessionId` signs in as. `MoeveClientConfig` gains `userName: string`; `ModuleOptions`, the manifest ("Connection" section) and `src/manifest.test.ts` gain the field in the same commit.

- [ ] **Step 1: Failing tests** (`vi.spyOn(globalThis, 'fetch')`): `fetchItem` posts an envelope containing `<itemNumber>1234567</itemNumber>` and `<companyId>1</companyId>`; a response with `exception[0].code = 18` → `{ output: [] }`; code `7002` → `AmetrasError` with `code: 7002` and `operation: 'fetchItem'`; HTTP 502 with an HTML body → `AmetrasTransportError` with `status: 502`; a timeout → `AmetrasTransportError`; `all()` over two pages with `loopId` `'A'` then none returns both pages' rows and sends `<loopId>A</loopId>` on the second call; `echo('test')` returns `'test'`.
- [ ] **Step 2: Run** `pnpm vitest run src/runtime/server/moeve/client.test.ts` → FAIL.
- [ ] **Step 3: Implement** with `fetch` and `AbortSignal.timeout(timeoutMs)`; parse with `fast-xml-parser` (`removeNSPrefix`, `isArray` from the operation table, values kept as strings except `xs:int`). `transport: 'fixtures'` reads `fixtures/<op>.json` through a static import map and answers without network.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: add the MÖVE SOAP client`.

### Task 5: Orchestr middleware and customer hook

**Files:**
- Create: `src/runtime/server/middleware/defineAmetras.ts`, `src/runtime/server/lib/config.ts`, `src/runtime/server/lib/customer.ts`, `src/runtime/server/lib/variant-id.ts`, `src/runtime/server/lib/variant-id.test.ts`, `src/runtime/server/lib/customer.nuxt.test.ts`, `vitest.nuxt.config.ts`
- Modify: `src/module.ts` (hook types), `vitest.config.ts` (add the nuxt project)

**Interfaces:**
- Produces:
  - `defineAmetras` = `defineOrchestr.meta({ app: name, label: 'Ametras MÖVE', logoUrl: '/app-ametras/logo.svg' }).extendRequest(({ event }) => ({ context: { moeve, customerNumber, config } }))`, re-exported as `defineAmetrasQuery`, `defineAmetrasLink`, `defineAmetrasComponentResolver`, `defineAmetrasAction`.
  - `context.customerNumber(): Promise<number>` throws canonical `UnauthenticatedError` when nothing resolves.
  - Nitro hook `ametras:customer:resolve` (bail): payload `{ event, result: { value?: number } }`; the identity provider sets `result.value`. Declared in `src/module.ts` `NitroRuntimeHooks`.
  - `parseVariantId(id: string): { itemNumber: number; itemVersion: number } | undefined`, `variantIdOf(itemNumber: number, itemVersion: number): string`.
  - `isEnabled(config, feature: AmetrasFeature): boolean` (absent → enabled).

- [ ] **Step 1: Failing tests**: `parseVariantId('1234567-01')` → `{ itemNumber: 1234567, itemVersion: 1 }`; `parseVariantId('abc')`, `'123-1'`, `''` → `undefined`; `variantIdOf(42, 3)` → `'0000042-03'`. Nuxt suite: with a handler on `ametras:customer:resolve` setting `result.value = 301`, `customerNumber()` resolves `301`; without, it rejects with `UnauthenticatedError`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS (plain and nuxt projects).
- [ ] **Step 5: Commit** `feat: add the Ametras middleware and customer hook`.

### Task 6: Stock

**Files:**
- Create: `src/runtime/shared/tokens/stock.ts`, `src/runtime/server/orchestr/product-variant/availability.resolver.ts`, `src/runtime/server/orchestr/product-variant/stock-levels.link.ts`, `src/runtime/server/orchestr/stock-level/base.resolver.ts`, `src/runtime/server/orchestr/stock-level/stock-location.link.ts`, `src/runtime/server/orchestr/stock-location/base.resolver.ts`, `src/runtime/server/orchestr/product-variant/stock-details.resolver.ts`, `src/runtime/server/lib/stock.ts`, `src/runtime/server/lib/stock.test.ts`, fixtures for `fetchItem`, `fetchItemStores`, `fetchPositionsOfStock`, `fetchItemReservation`, `fetchStockInformationDebitHierarchy`

**Interfaces:**
- Produces tokens: link `ametras/product-variant/stock-levels` (ProductVariant → StockLevel, multi), link `ametras/stock-level/stock-location` (StockLevel → StockLocation, single); components on `ProductVariant`: `ametrasIncomingStock` (`{ positions: { quantity, orderNumber, expectedDelivery?: string, confirmedDelivery?: string, receiptDate?: string }[] }`), `ametrasReservations` (`{ reserved: number }`), `ametrasStockHierarchy` (`{ warehouse, warehouseOrdered, exhibition, exhibitionOrdered, dropship: number; orderBlock: boolean }`).
- StockLevel id `${variantId}@${storeKey}`; StockLocation id `${storeKey}`, base from `stores` option (`{ key: number; name: string; address?: … }`).
- Pure: `availabilityOf(rows: MoeveOutput<'fetchItem'>[]): { status, quantity }`, `stockLevelOf(row): StockLevelBase`.

**Configuration** (each field in `ModuleOptions`, the manifest "Retailer setup" section with an example in its description, and the manifest test):
- `stores[]` gains `safetyStock?: number` (whole units held back per store; shown and summed stock is `max(0, available - safetyStock)`) and `storehouseLocationCode?: string` (MÖVE's letter, so a row keyed `L` + `501` finds store `501`).
- `orderBlockCodes: string[]`: `orderBlock` values that mean "cannot be ordered", default `['J']`; a retailer sets e.g. `['K', 'V']`.
- `handlingDays?: Record<string, number>`: working days from stock to dispatch per MÖVE delivery type; `ProductVariant.availability.availabilityDate` = today + days when the variant's delivery type is known (from `fetchItem` if it carries it, otherwise left out until master data lands).
- Tests: safety stock floors at 0 and is subtracted per store before summing; a configured order-block code turns 0 available into `outOfStock`; handling days skip weekends.

- [ ] **Step 1: Failing tests** for the pure functions: available 3 → `{ status: 'inStock', quantity: 3 }`; available 0 with order stock 2 → `backorder`; `orderBlock: 'J'` and 0 available → `outOfStock`; rows summed across storehouse locations.
- [ ] **Step 2–4:** Run → FAIL, implement, run → PASS. Resolvers call MÖVE per variant (no batch function exists) with at most 5 in flight; a variant whose call fails or whose id does not parse is left out with a warning naming it. Caches: availability `30s`, stock levels `60s`, hierarchy and reservations `60s`, incoming `10m`.
- [ ] **Step 5: Commit** `feat(stock): live stock from MÖVE`.

### Task 7: Orders

**Files:**
- Create: `src/runtime/shared/tokens/order.ts`, `src/runtime/server/orchestr/order/all.query.ts`, `src/runtime/server/orchestr/order/by-id.query.ts`, `src/runtime/server/orchestr/order/base.resolver.ts`, `src/runtime/server/orchestr/order/items.link.ts`, `src/runtime/server/orchestr/order-item/base.resolver.ts`, `src/runtime/server/orchestr/order-item/detail.resolver.ts`, `src/runtime/server/orchestr/order-item/product-variant.link.ts`, `src/runtime/server/lib/order.ts`, `src/runtime/server/lib/order.test.ts`, fixtures for `fetchTenSalesContracts`, `fetchSalesContractHead`, `fetchTenPositionsOfSalesContract002`, `fetchPositionDetailOfSalesContract`

**Interfaces:**
- Order id `${typeOfSalesContract}-${numberOfSalesContract}`; OrderItem id `${orderId}-${positionNumber}`.
- `ecommerce/order/all`, `ecommerce/order/by-id`, `ecommerce/order/items`, `ecommerce/order-item/product-variant`; components `Order.base`, `Order.state`, `Order.cost`, `Order.addresses`, `OrderItem.base`, `OrderItem.cost`, `OrderItem.fulfillment`; own components `Order.ametrasDetails` (deposit, open amount, financing, delivery window, delivery block, place of dispatch, codes) and `OrderItem.ametrasScheduling` (`{ deliverySchedulable: boolean; pickUpSchedulable: boolean; deliveryDate?: string; pickUpDate?: string; tracking?: … }`).
- Pure: `deliveryStatusOf(code: number): WellKnownDeliveryStatus` — 0,1,2,3,21,22,23 → `pending`; 4,5,6,7 → `pending`; 8,10 → `delivered`; 9 → `partially-shipped`; 20 → `cancelled`; other → `pending`. `schedulingOf(position, head)` per the documentation's rule: receipt date > 0, dispatch date 0, asset code not `R`/`S`, head delivery block not `J`; delivery for delivery code `C`/`F`, pickup for `H`/`Z`. `isKitchenOrder(head)` = asset code `K` (no positions requested).

**Configuration** (same rule: `ModuleOptions`, manifest, manifest test):
- `outstandingSign: 'negative' | 'positive'`, default `'negative'`: which sign of `bottomLineOfSalesContract` means "still open"; `Order.cost.outstanding` is always a positive amount or absent.
- `codeMappings.orderStatus?` / `codeMappings.positionStatus?`: MÖVE status code to canonical status, overriding the documented defaults; `codeMappings.statusLabels?`: code to the label shown as `statusLabel`.
- `scheduling`: `{ scope: 'partialDelivery' | 'order' (default 'partialDelivery'); kitchenStoreKeys: number[]; skipSupplierNumbers: number[]; skipAssetCodes: string[] (default ['T']) }`. Skipped positions do not count toward the rule; a position in a kitchen store is never schedulable; `scope: 'order'` requires every counted position of the whole order to pass.
- `stores[]` gains `dispatchKeys?: string[]` (delivery code + place-of-dispatch number, e.g. `H501`) and optional `address`/`openingHours`, so a pickup delivery resolves to its pickup location; an unmapped key leaves the location out with a warning, never a throw.
- Position status 7 maps to in-progress (a delay), not a missed appointment.
- Tests: each scheduling option flips `schedulingOf`; sign handling both ways; a status override wins over the default; an unmapped dispatch key warns.

- [ ] **Step 1: Failing tests** for `deliveryStatusOf` (every code above), `schedulingOf` (each condition flips the result), `isKitchenOrder`, and the head mapper turning the fixture into `Order.base` with `placedAt` ISO and totals in cents.
- [ ] **Step 2–4:** Run → FAIL, implement, run → PASS. All handlers read `customerNumber()`; an order id that is not the customer's answers `OrderNotFoundError`. No cache blocks.
- [ ] **Step 5: Commit** `feat(orders): order history and detail from MÖVE`.

### Task 8: Appointments, customer card, coupons

**Files:**
- Create: `src/runtime/shared/tokens/appointment.ts`, `customer-card.ts`, `coupon.ts`; actions under `src/runtime/server/orchestr/appointment/`, `customer-card/`, `coupon/`; `src/runtime/server/lib/appointment.ts` + test; fixtures for `createDateRequest`, `createTermination`, `createPickUpTermination`, `checkCustomerCardId`, `createCustomerCard`, `fetchCustomerCoupons`, `checkCoupon`, `createCoupon`

**Interfaces:**
- Actions: `ametras/appointment/delivery-dates` (`{ orderItemId }` → `{ dates: { date: string; dayTime?: string }[] }`), `ametras/appointment/book-delivery` (`{ orderItemId, date, dayTime? }`), `ametras/appointment/book-pickup` (`{ orderItemId, date, time? }`), `ametras/customer-card/check` (`{ cardId }` → `{ valid: boolean; customerNumber?: number }`), `ametras/customer-card/create` (customer data → `{ cardNumber: string }`), `ametras/coupon/customer-coupons` (→ `{ coupons: { code: string; value: Money; validUntil?: string }[] }`), `ametras/coupon/check` (`{ code }` → `{ valid: boolean; value?: Money; validUntil?: string }`), `ametras/coupon/create` (`{ value: Money; recipient… }` → `{ code: string }`).
- These names may change to canonical ones once the canonical-types proposal is decided; keep handlers thin so a rename is a token swap.

**Configuration** (same rule):
- `customerCard: { createOperation: 'createCustomerCard' | 'createCustomerCard002' (default the documented one); medium: 'D' | 'P' (default 'D'); origin: string (default 'S') }`. Card numbers are strings of up to 17 digits, sent as digits even where the WSDL types the field `xs:int`.
- `codeMappings.couponType?` / `codeMappings.couponStatus?`: MÖVE code to `kind`/`status`; an unknown code yields kind `gift-card`, status unknown, with a warning.
- `codeMappings.dayTime?`: MÖVE day-time code (e.g. `G`, `V`, `N`) to canonical day part and label.
- `appointments.maxDateRequests` (default 6): `createDateRequest` calls per options request; options are never cached and fetched only on request. A head `deliveryBlock` of `J` and an already booked date both answer not schedulable.
- Coupons are checked here and settled in the order handover; no reservation.
- Tests: the configured create operation is the one called; an unknown coupon code warns and maps to the fallback; the date-request loop stops at the cap.

- [ ] **Step 1: Failing tests**: booking an item `schedulingOf` rejects throws a `NotSchedulableError` before any MÖVE call; coupon value maps to cents; an unknown coupon (MÖVE exception) → `{ valid: false }`.
- [ ] **Step 2–4:** Run → FAIL, implement, run → PASS. Each action checks `isEnabled(config, feature)`.
- [ ] **Step 5: Commit** `feat: appointments, customer card and coupons`.

### Task 9: Selection orders, address lookup, newsletter

**Files:**
- Create: `src/runtime/shared/tokens/selection-order.ts`, `address.ts`; actions under `src/runtime/server/orchestr/selection-order/`, `address/`, `newsletter/subscribe.action.ts`; fixtures for `fetchTenSampledSalesContracts002`, `confirmationOfSampledSalesContract`, `deletePositionOfSampledSalesContract`, `fetchPostCodes`, `fetchStreets`, `changeNewsletterFlag`

**Interfaces:**
- Actions: `ametras/selection-order/get-all`, `ametras/selection-order/confirm` (`{ orderId }`), `ametras/selection-order/remove-position` (`{ orderItemId }`), `ametras/address/postcodes` (`{ query, country? }` → `{ postcodes: { postcode, city }[] }`), `ametras/address/streets` (`{ postcode, query }` → `{ streets: string[] }`), canonical `newsletter/subscribe` via `changeNewsletterFlag` with `changeNewsletterFlagDummy`.

- [ ] **Step 1: Failing tests**: newsletter error `7026` (mail not in customer master) maps to the canonical newsletter error, `1987` to an invalid-email error; postcode results de-duplicated.
- [ ] **Step 2–4:** Run → FAIL, implement, run → PASS.
- [ ] **Step 5: Commit** `feat: selection orders, address lookup and newsletter`.

### Task 10: Order handover (server-side)

**Files:**
- Create: `src/runtime/server/moeve/handover.ts`, `src/runtime/server/moeve/handover.test.ts`, `src/runtime/server/moeve/handover-schema.ts`

**Interfaces:**
- Produces: `submitOrder(client: MoeveClient, order: HandoverOrder, store: HandoverStore, opts: CodecOptions & { mandatoryFields?: Record<string, string[]> }): Promise<{ salesContractNumber: number; resumed: boolean }>`.
- `HandoverOrder` (zod): `externalOrderNumber`, `storeKey`, `customer` (existing number or new customer data, guest flag), `billingAddress`, `deliveryAddress?`, `items` (`{ kind: 'listed'; variantId; quantity; price: Money; discount? } | { kind: 'catalog'; ean?; modelNumber?; titles: string[]; price: Money; quantity }`), `payment` (`{ meansOfPayment: string; amount: Money; deposit?: { amount: Money; date: string }; klarna?: … }`), `deliveryCode`, `typeOfDeliveryKey`.
- `HandoverStore = { get(key: string): Promise<HandoverState | undefined>; set(key: string, state: HandoverState): Promise<void> }` — a real second implementation is expected (Nitro storage, Checkoutr), so this is an interface, not a test seam.
- Sequence: customer (create if new) → `createSalesContractHeadExt01002` → `createAdressOfDelivery` (if delivery address) → each position (`createSalesContractPositionExt01` / `createSalesContractPositionCatalog002`) → `setMeansOfPayment` with the external order number at Dummy 55–89 → `checkSalesContractHead`. State is stored after each step, keyed by `externalOrderNumber`.

**Configuration** (same rule):
- `shippingCostArticles?: Record<string, string>`: shipping method key to MÖVE variant id (`NNNNNNN-NN`) booked as the shipping-cost position when shipping costs are above 0; `shippingPriceCode` (default `'1'`).
- `priceCodeByShippingMethod?: Record<string, string>`, falling back to `codeMappings.position.priceCode`.
- `discountArticle?: string`: variant id for promotion and credit lines (e.g. `9999999-95`); without it such lines fail validation before any call.
- `paymentReferences?: Record<string, { prefix?: string; lastChars?: number }>`: per means of payment, how the payment provider's transaction reference goes into `additionalInformation` (e.g. PayPal `{ prefix: 'RefNr ' }`, Klarna `{ lastChars: 25 }`); `HandoverOrder.payment` gains `transactionReference?: string`.
- `pickupDispatch: { code: string; number: number }` default `{ code: 'L', number: 1 }`, overridden per pickup location by `stores[].dispatchCode/dispatchNumber`; `HandoverOrder` gains `pickupLocationId?`.
- Head `deliveryDate` = ISO week (`YYYY00KW`) of today + the largest `leadTimeDays` of the items in working days (`HandoverOrder.items[].leadTimeDays?`), the current week without any.
- `typeOfInformation` (default `'1'`).
- Tests: shipping-cost position added and marked `*LAST`; payment reference shaped per config; pickup dispatch override; delivery week across a year boundary.

- [ ] **Step 1: Failing tests** with an in-memory store and mocked `fetch`: the full sequence calls the operations in that order; a failure after the head leaves state `{ step: 'positions', salesContractNumber }` and a retry resumes at positions without a second head; mandatory fields from config missing → `AmetrasValidationError` before any call; texts pass `toMoeveText`; street over 30 → validation error.
- [ ] **Step 2–4:** Run → FAIL, implement, run → PASS. No Orchestr action yet (open question 6).
- [ ] **Step 5: Commit** `feat: order handover to MÖVE`.

### Task 11: Verify and document

- [ ] **Step 1:** `README.md`: what the app does, configuration fields with their JSON shapes and a worked example of one retailer setup, the `ametras:customer:resolve` hook, the variant id convention, how to regenerate from a WSDL.
- [ ] **Step 2:** One changeset describing the app for its consumer.
- [ ] **Step 3:** Run `pnpm dev:prepare && pnpm lint && pnpm test:types && pnpm test && pnpm prepack` → all pass.
- [ ] **Step 4: Commit** `docs: document the Ametras connector`.

---

## Decision point: after Task 11

Not planned until decided (design doc, open questions):

- **Identity** (Q2): whether this app implements `ecommerce/auth/*` and `ecommerce/customer/*` against MÖVE (`checkMailLogin003`, `createCustomer002`, `changeCustomer002`, `fetchPassword`, `changePassword`) or only answers `ametras:customer:resolve` from Customr.
- **Writing master data into the PIM** (Q1): a later phase of this app, reusing `src/runtime/server/moeve/` with an Artikelmanager client generated the same way from the Artikelmanager WSDL; planned once the PIM write API is known.
- **Handover trigger** (Q6) and **state store** (Q5): then an action or route over `submitOrder`.
