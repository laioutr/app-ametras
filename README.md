# Ametras MÖVE for Laioutr

[![Laioutr][laioutr-src]][laioutr-href]
[![npm version][npm-version-src]][npm-version-href]
[![License][license-src]][license-href]
[![Nuxt][nuxt-src]][nuxt-href]

A [Laioutr](https://laioutr.com) app that connects a furniture retailer's Ametras MÖVE system to a Laioutr storefront.
It holds no UI: it provides the data layer, and sections and blocks of other apps bind to it.

## Install

1. Add the package to the project and list it under `apps` in `laioutrrc.json`.
2. Fill in the settings in the Cockpit, under **Ametras MÖVE**. They are declared in `laioutr.manifest.json`.

## Settings

**Connection**

| Setting                       | Meaning                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------- |
| Gateway URL, Company id       | Where MÖVE answers and the company the storefront trades under. Required.                   |
| User name                     | The MÖVE user the session request signs in as. Required.                                    |
| Dialog name                   | The name MÖVE records on every request. Defaults to `Laioutr`.                              |
| Default store key             | The MÖVE store a request without a store of its own is booked to. See below.                |
| Currency                      | ISO 4217 code of every amount. Defaults to `EUR`.                                           |
| Amounts carry a decimal point | For a MÖVE that writes 19.99 where others write 1999.                                       |
| Gateway headers               | Secret. A JSON object of headers a gateway in front of MÖVE requires: `{"x-api-key": "…"}`. |
| Timeout in milliseconds       | Defaults to 8000.                                                                           |

The build stops without a gateway URL, a company id and a user name, and on a gateway URL that is not an http or https
URL or holds a space. It also stops without a default store key while `stock`, `customerCard` or `selectionOrders` is
on: stock is read from that store, cards are issued at it, and a selection order without a store falls back to it.
MÖVE offers no request that only reads, so the app has no connection test.

Gateway headers are the only credentials the app sends. A gateway that requires a client certificate (mTLS) is not
supported in this release.

The `transport` module option set to `fixtures` answers from synthetic data and is meant for development only; the
playground uses it. It is not a Cockpit setting: the manifest leaves it out, so only a project's `nuxt.config` sets it.

**Retailer setup.** Everything that differs from one retailer's MÖVE to the next is a JSON value, except the choice
`outstandingSign`. Each field below is optional, and the Cockpit shows its expected shape beside it. The settings are
validated when the project builds and again when the server starts, and a value of the wrong shape, or a feature or
code mapping the app does not know, stops either with an error that names the option and the key.

| Field                       | JSON shape                                                                                                                                          | What it does                                                                                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `features`                  | `{ "<feature>": true \| false }`                                                                                                                    | Switches `stock`, `orders`, `appointments`, `customerCard`, `coupons`, `selectionOrders`, `addressLookup` and `newsletter`. See below.         |
| `mandatoryFields`           | `{ "<operation>": ["<field>", …] }`                                                                                                                 | Input fields of a MÖVE operation the order handover must fill; a field inside a structure is joined by a dot, such as `customer.dateOfBirth`.  |
| `codeMappings`              | object of maps, see below                                                                                                                           | Laioutr identifiers to the retailer's MÖVE codes, and MÖVE codes to statuses and labels.                                                       |
| `stores`                    | `[{ "key", "name", "kind", "storehouseLocationCode", "safetyStock", "dispatchKeys", "dispatchCode", "dispatchNumber", "address", "openingHours" }]` | The retailer's warehouses and showrooms by MÖVE store key. Once set, only their stock counts.                                                  |
| `orderBlockCodes`           | `["J"]`                                                                                                                                             | MÖVE order-block values that mean an article cannot be ordered. Default `["J"]`.                                                               |
| `outstandingSign`           | `"negative"` or `"positive"`                                                                                                                        | Which sign of an order's bottom line means the customer still owes it. Default `negative`.                                                     |
| `scheduling`                | `{ "scope", "kitchenStoreKeys", "skipSupplierNumbers", "skipAssetCodes", "excludeDeliveryBlocked", "excludeBooked" }`                               | Which positions must be ready before an appointment can be booked.                                                                             |
| `customerCard`              | `{ "createOperation", "medium", "origin" }`                                                                                                         | The operation, medium and origin a new customer card is issued with.                                                                           |
| `appointments`              | `{ "maxDateRequests", "defaultDayTimeCode" }`                                                                                                       | How often a request for delivery dates may ask MÖVE (default 6), and the day-time code a delivery is booked with when the customer names none. |
| `addressLookup`             | `{ "defaultCountry": "DE" }`                                                                                                                        | The country an address lookup searches by default, a key of `codeMappings.country`.                                                            |
| `newsletter`                | `{ "flag": "J", "channels": ["EM"] }`                                                                                                               | The value of MÖVE's newsletter flag and up to ten channel codes of one or two characters a subscription sets.                                  |
| `shippingCostArticles`      | `{ "<shipping method>": "NNNNNNN-NN" }`                                                                                                             | The article each shipping method's costs are booked as. See [Order handover](#order-handover).                                                 |
| `shippingPriceCode`         | text, default `"1"`                                                                                                                                 | The price code of the shipping-cost position.                                                                                                  |
| `priceCodeByShippingMethod` | `{ "<shipping method>": "<price code>" }`                                                                                                           | The price code an order's positions are booked with, in place of `codeMappings.position.priceCode`.                                            |
| `discountArticle`           | `"NNNNNNN-NN"`                                                                                                                                      | The article promotion and credit lines are booked as. Without it an order with such a line is refused.                                         |
| `paymentReferences`         | `{ "<means of payment>": { "prefix", "lastChars" } }`                                                                                               | How a payment provider's transaction reference is written into MÖVE; `lastChars` keeps only the last characters, `prefix` goes before them.    |
| `pickupDispatch`            | `{ "code": "L", "number": 1 }`                                                                                                                      | The place of dispatch of an order collected by the customer, unless its store sets `dispatchCode` and `dispatchNumber`. Default `L` and 1.     |
| `typeOfInformation`         | text, default `"1"`                                                                                                                                 | The type of information MÖVE records on a sales contract the storefront hands over.                                                            |

MÖVE stores 25 characters of a payment reference, the prefix included; the handover refuses an order whose reference is
longer once its `paymentReferences` rule is applied.

`features` has one switch per feature. Each is on unless set to `false`, except `newsletter`, which is off until set to
`true`. `codeMappings` takes the maps `salutation`, `country`, `meansOfPayment`, `deliveryCode` and `typeOfDeliveryKey`,
each of identifier to code, and `position` with `priceCode`, `planningCode` and `code1`. Running the other way, from a
MÖVE code to a value, are `orderStatus`, `orderDeliveryStatus`, `positionStatus`, `statusLabels`, `dayTime`,
`couponType` and `couponStatus`; they are described where they apply below.

### Example: one retailer's settings

Invented values for a retailer with a central warehouse, one showroom and PayPal and Klarna as payment providers. Each
key is a Cockpit field; the JSON fields take the value as written.

```json
{
  "endpoint": "https://moeve.example.com/gateway",
  "companyId": 1,
  "userName": "storefront",
  "dialogName": "Laioutr",
  "defaultStoreKey": 501,
  "currency": "EUR",
  "amountsWithDecimalPoint": false,
  "gatewayHeaders": "{\"x-api-key\": \"<secret>\"}",
  "timeoutMs": 8000,
  "features": { "stock": true, "orders": true, "appointments": true, "coupons": true, "newsletter": false },
  "mandatoryFields": { "createCustomer": ["customer.dateOfBirth"] },
  "codeMappings": {
    "salutation": { "mr": "1", "ms": "2" },
    "country": { "DE": "D", "AT": "A" },
    "meansOfPayment": { "paypal": "PP", "klarna": "KL", "invoice": "RE" },
    "deliveryCode": { "delivery": "C", "pickup": "H" },
    "position": { "priceCode": "2", "planningCode": "1", "code1": "W" },
    "orderStatus": { "8": "completed" },
    "statusLabels": { "4": "Goods received" },
    "dayTime": { "V": { "dayPart": "morning", "label": "Morning" }, "N": { "dayPart": "afternoon", "label": "Afternoon" } }
  },
  "stores": [
    {
      "key": 501,
      "name": "Central warehouse",
      "kind": "warehouse",
      "storehouseLocationCode": "L",
      "safetyStock": 1,
      "dispatchKeys": ["H501"],
      "dispatchCode": "H",
      "dispatchNumber": 501,
      "address": { "address1": "Lagerstraße 1", "city": "Beispielstadt", "postalCode": "12345", "countryCode": "DE" },
      "openingHours": { "timeZone": "Europe/Berlin", "schedule": { "1": [{ "start": "10:00", "end": "19:00" }] } }
    },
    { "key": 502, "name": "Showroom", "kind": "showroom" }
  ],
  "orderBlockCodes": ["J"],
  "outstandingSign": "negative",
  "scheduling": { "scope": "partialDelivery", "kitchenStoreKeys": [503], "skipAssetCodes": ["T"] },
  "appointments": { "maxDateRequests": 6, "defaultDayTimeCode": "G" },
  "addressLookup": { "defaultCountry": "DE" },
  "shippingCostArticles": { "delivery": "9999999-90" },
  "shippingPriceCode": "1",
  "priceCodeByShippingMethod": { "delivery": "3", "pickup": "5" },
  "discountArticle": "9999999-91",
  "paymentReferences": { "paypal": { "prefix": "RefNr " }, "klarna": { "lastChars": 25 } },
  "pickupDispatch": { "code": "L", "number": 1 },
  "typeOfInformation": "1"
}
```

## Variant ids

A variant id is a MÖVE article id: a 7-digit item number and a 2-digit version, zero-padded and joined by a dash,
`NNNNNNN-NN`, so item 1234 in version 5 is `0001234-05`. The same form names a variant in stock tokens, in
`ecommerce/order-item/product-variant` and in the order handover, and in `shippingCostArticles` and `discountArticle`.
An id of any other form is left out of the stock tokens with a warning, and the order handover refuses it. The product
catalogue must therefore carry MÖVE article ids as its variant ids.

## Identifying the customer

Every token that reaches one customer's data (orders, appointments, customer card creation, the customer's coupons,
selection orders) needs that customer's MÖVE customer number, and this app has no login of its own. The project's identity provider supplies the
number through the Nitro hook `ametras:customer:resolve`, a bail hook: it receives `{ event, result }`, and a handler
sets `result.value` to the customer number, a positive integer. A handler that sets nothing leaves the visitor a guest,
and a value that is not a positive integer is treated the same, with a warning. The hook is asked at most once per
request, and only when orchestr says the answer reaches this visitor alone (audience `visitor`); for any other audience
the customer-bound tokens answer as unauthenticated, so one visitor's data never reaches a shared cache.

```ts
// server/plugins/ametras-customer.ts in the project
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('ametras:customer:resolve', async ({ event, result }) => {
    const customer = await identityProvider.customerOf(event); // the project's own lookup
    if (customer?.moeveCustomerNumber) result.value = customer.moeveCustomerNumber;
  });
});
```

## Live stock

With the `stock` feature on (the default), the app reads stock live from MÖVE, one call per variant and at most five
at a time. Variant ids are MÖVE article ids, see [Variant ids](#variant-ids); any other id is left out with a warning.

| Token                                                         | What it carries                                                                         | Cached |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------ |
| `ProductVariant.availability`                                 | Status and quantity summed over the configured stores, net of each store's safety stock | 30 s   |
| `ametras/product-variant/stock-levels` → `StockLevel.base`    | Stock per configured store, id `<variant id>@<store key>`                               | 60 s   |
| `ametras/stock-level/stock-location` → `StockLocation.base`   | The store, from the `stores` setting, id `<store key>`                                  | 1 h    |
| `ProductVariant.ametrasReservations`, `ametrasStockHierarchy` | Reserved units; stock by MÖVE's debit hierarchy                                         | 60 s   |
| `ProductVariant.ametrasIncomingStock`                         | Purchase order positions with their delivery dates                                      | 10 min |

A variant is in stock while any is available, even under an order block. Without stock it is on backorder, since it
can be ordered from the supplier, unless one of the `orderBlockCodes` forbids ordering; then it is out of stock.

`ProductVariant.availability` is canonical, and a commerce app such as the Shopware app resolves it too. This app's
resolver registers with `order: -10`, below the default, so the commerce app keeps availability; a project that wants
MÖVE's live stock picks it in `laioutrrc.json` under `config.orchestr.providers`:

```json
{
  "config": {
    "orchestr": { "providers": { "entities": { "ProductVariant": { "components": { "availability": "@laioutr-app/ametras" } } } } }
  }
}
```

Without that line, the higher order decides while the project configures no provider at all; once it configures one
for any entity, a variant takes the availability of the app whose query produced it. The stock levels and the
`ametras…` components come from this app alone and need no setting.

## Orders

With the `orders` feature on (the default), a signed-in customer sees their MÖVE sales contracts. The project's identity
provider names the customer through the Nitro hook `ametras:customer:resolve` (see
[Identifying the customer](#identifying-the-customer)); without it every order token answers as unauthenticated. An order belongs to the customer only if MÖVE lists it for their customer number, so any other id
is not found. Nothing is cached: the data belongs to one visitor.

| Token                                                             | What it carries                                                                                 |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `ecommerce/order/all`, `ecommerce/order/by-id`                    | The customer's orders, newest first, id `<contract type>-<contract number>`                     |
| `Order.base`, `state`, `cost`, `addresses`                        | Number and placement time, status from MÖVE's order status, invoice total, billing and delivery |
| `Order.deliveries`                                                | One delivery per partial delivery: status, method, tracking, its own window, address and lines  |
| `Order.ametrasDetails`                                            | Deposit, open amount, financing, delivery block, place of dispatch and codes                    |
| `ecommerce/order/items` → `OrderItem.base`, `cost`, `fulfillment` | The positions, id `<order id>-<position number>`; a kitchen order lists none                    |
| `OrderItem.ametrasScheduling`                                     | Whether a delivery or pickup can be booked, booked dates and how exact the expected date is     |
| `ecommerce/order-item/product-variant`                            | The variant of an article position, id `NNNNNNN-NN`                                             |

The order tokens are canonical, and a commerce app such as the Shopware app implements them too. This app's order
queries and links, and its resolvers of the canonical `Order` and `OrderItem` components, register with `order: -10`,
below the default, so the commerce app keeps the project's orders; a project that shows MÖVE's orders picks it under
`config.orchestr.providers`:

```json
{ "config": { "orchestr": { "providers": { "entities": { "Order": "@laioutr-app/ametras", "OrderItem": "@laioutr-app/ametras" } } } } }
```

`codeMappings.orderStatus`, `orderDeliveryStatus` and `positionStatus` replace the documented status meanings, and
`codeMappings.statusLabels` supplies the label an order shows; without one, none is shown. A position status 7 reads as
`delayed`, since its goods are not at the pickup location yet. A delivery's method is `local-delivery` for `C` and `F`
and `pickup` for `H` and `Z`, named by the `codeMappings.deliveryCode` key of its code. A pickup is addressed to the
store whose `dispatchKeys` list its delivery code and place-of-dispatch number, such as `H501`; `ametrasDetails` adds
that store's `openingHours`. A position can be scheduled when its goods are in and not yet dispatched, it is a delivery
(`C`, `F`) or pickup (`H`, `Z`) not yet booked, the order carries no delivery block `J`, and every position that ships
with it, by partial delivery or with `scheduling.scope: "order"` the whole order, is ready too; positions of a skipped
supplier or asset code do not count. `scheduling.excludeDeliveryBlocked: false` ignores the block, and
`scheduling.excludeBooked: false` lets a booked appointment be booked again.

## Appointments

With the `appointments` feature on (the default), a signed-in customer books the delivery or pickup of an order item
that `OrderItem.ametrasScheduling` marks as schedulable. Each action checks that the item belongs to the customer (any
other id is not found) and applies the scheduling rule again before it books anything; an item it holds back answers
`NotSchedulableError` (code `AMETRAS_NOT_SCHEDULABLE`).

| Action                               | What it does                                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `ametras/appointment/delivery-dates` | Dates MÖVE proposes for a delivery, five per request from `from` (today by default), and `nextFrom` |
| `ametras/appointment/book-delivery`  | Books the delivery on a date, with a day time                                                       |
| `ametras/appointment/book-pickup`    | Books the pickup on a date, at a time if given, within the opening hours of its store               |

MÖVE treats a request for dates as work of its own, so one call of `delivery-dates` asks at most
`appointments.maxDateRequests` times (default 6) and nothing is cached; the frontend asks only when the customer opens
scheduling. A pickup has no proposed dates: the frontend picks a day within the store's `openingHours`, and
`book-pickup` refuses a day or time the store is closed. MÖVE requires a day time for a delivery: the customer names a
code or a day part of `codeMappings.dayTime` (code to `{ "dayPart", "label" }`, which the dates show), or the booking
uses `appointments.defaultDayTimeCode`; without either it is refused.

## Customer card

With the `customerCard` feature on (the default):

- `ametras/customer-card/check` answers only whether MÖVE knows a card number of up to 17 digits, open to guests.
- `ametras/customer-card/create` issues a card to the signed-in customer, through `customerCard.createOperation`
  (`createCustomerCard` by default), at the customer's store or the default store. It requires the version of the card
  terms the customer accepted; MÖVE does not store it, so the project records it with the customer. Every call creates
  another card in MÖVE, a plastic one included with medium `P`, and the app keeps no record of cards issued, so the
  project must gate it, for example offer it only to customers without a card.

## Coupons

With the `coupons` feature on (the default):

- `ametras/coupon/customer-coupons` lists the signed-in customer's coupons with what is left on them.
- `ametras/coupon/check` tells whether a coupon can be redeemed now, by its voucher number as `code` (the number the
  list shows) and an optional `pin` printed beside it; an unknown number is `valid: false`. A coupon is only checked:
  MÖVE settles it when the order is handed over, and nothing is held back in between. It is open to guests and answers
  the spendable balance of any number it is given.

`codeMappings.couponType` maps MÖVE's coupon types to a kind (`gift-card`, `reward`, `store-credit`) and
`codeMappings.couponStatus` a coupon's asset code to a status. An unmapped type reads as `gift-card` and an unmapped
asset code as `unknown`, each with a warning. Coupons are issued only on the server, when the order handover passes on a
sold voucher; no action mints one.

## Selection orders

With the `selectionOrders` feature on (the default), a signed-in customer sees and settles their selection orders, the
offers MÖVE keeps as sampled sales contracts until the customer confirms them.

| Action                                    | What it does                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `ametras/selection-order/get-all`         | The customer's selection orders, newest first, each with its offer deadline, total and positions |
| `ametras/selection-order/confirm`         | Confirms one by its `orderId`                                                                    |
| `ametras/selection-order/remove-position` | Removes a position by its `orderItemId` and answers the selection as MÖVE lists it afterwards    |

Ids follow the orders: `<contract type>-<contract number>` and `<selection id>-<position number>`, with money in cents.
A selection belongs to the customer only if MÖVE lists it for their customer number, and both writes check that first:
any other id, malformed or someone else's, is `OrderNotFoundError`. A repeat call meets the same check, so confirming
a selection MÖVE no longer lists, or removing a position already gone, is not found; a selection MÖVE still lists after
its confirmation is sent to MÖVE again, which decides. `remove-position` answers no
`selectionOrder` once MÖVE no longer lists the selection, as after its last position. An unreadable selection is left
out of the list with a warning, and one whose positions MÖVE does not answer is listed without `items`.

## Address lookup

With the `addressLookup` feature on (the default), `ametras/address/postcodes` suggests postcodes and places for what a
visitor has typed (a query starting with a digit searches postcodes, any other places) and `ametras/address/streets`
the streets of a postcode. Both are open to guests, need at least two characters, answer one page of MÖVE's result with
each postcode and place, or each street, once, and search the request's `country`, by default `addressLookup.defaultCountry`,
through `codeMappings.country`.

## Newsletter

The `newsletter` feature is the one feature off by default: installing the app for stock or orders must not make MÖVE
the project's newsletter provider. With `features.newsletter` set to `true`, the app implements the canonical
`newsletter/subscribe`: it sets MÖVE's
newsletter flag to `newsletter.flag` (`J` by default) on the customer record of the email address and writes
`newsletter.channels` into MÖVE's channels. MÖVE only flags a customer it already knows: it creates no subscriber, sends
no confirmation and does no double opt-in, so the project must obtain and record consent itself. An address MÖVE knows
no customer by answers `NewsletterEmailUnknownError` (code `AMETRAS_NEWSLETTER_EMAIL_UNKNOWN`, MÖVE code 7026), one MÖVE
rejects answers the canonical `InvalidFieldError` on `email` (MÖVE code 1987), and a repeat subscription answers
`success` again.

Other apps implement `newsletter/subscribe` too. This one registers with `order: -10`, below the default, so a dedicated
newsletter app wins; a project that wants MÖVE switches the feature on and picks it in `laioutrrc.json` under
`config.orchestr.providers`. While the feature is off, the action answers `AmetrasFeatureDisabledError` without calling
MÖVE.

The appointment, customer card, coupon, selection order, address lookup and newsletter features answer
`AmetrasFeatureDisabledError` (code `AMETRAS_FEATURE_DISABLED`) while switched off, and nothing of them is cached.

**Rate limits.** The app limits nothing itself. The project must rate-limit per client `ametras/customer-card/check`
(it confirms guessed card numbers), `ametras/customer-card/create` (every call creates a card),
`ametras/coupon/check` (it answers the balance of guessed voucher numbers), `ametras/address/postcodes` and
`ametras/address/streets` (each call is a MÖVE request, open to guests), and `newsletter/subscribe` when MÖVE provides it
(it tells whether an email address belongs to a customer).

## Order handover

The app carries the handover that writes a placed storefront order into MÖVE as a sales contract. It is built and
tested, but **a project cannot call it yet**: the package exports no handover function, action or route, because what
triggers a handover and where its state is kept come in a later release. This section describes how it behaves. Its
state store has two methods, `get(key)` and `set(key, state)`, and a handover answers the sales contract number.

MÖVE has no transaction, so the handover writes in this order and records its progress after each step:

1. **Customer.** Created from the billing address and the order's email address when the order names no existing
   customer (`kind: "new"`, as a guest or not); skipped for `kind: "existing"`.
2. **Head.** The sales contract head, with the delivery week from the items' largest lead time.
3. **Delivery address.** Only when the goods go to an address other than the billing address.
4. **Positions.** One per item: listed articles, catalogue articles, sold vouchers, promotion and credit lines (booked as
   `discountArticle`) and, when the shipping costs are above 0, the shipping-cost article of the shipping method as the
   last position.
5. **Means of payment** (`setMeansOfPayment`), with the storefront's order number, the deposit and the provider's
   transaction reference.
6. **Head check** (`checkSalesContractHead`).
7. **Coupons.** One `createCoupon` per sold voucher.

**State is kept per `externalOrderNumber`.** A retry with the same number resumes at the step that did not finish, and
a finished order answers its sales contract number without calling MÖVE. The state holds a hash of the order it began
with, so a retry that carries a changed order is refused instead of writing a different order into the same contract.

**Before anything is written**, the whole order is checked and every MÖVE input is built. An order is refused when a
code mapping, a field of `mandatoryFields` or a valid article id is missing; when a text exceeds its MÖVE field or holds
a character MÖVE cannot store; and when the money does not add up. Money is reconciled first: the total must not be
below 0 and must equal the items, discounts (negative amounts) and shipping costs, and the payment must equal the
total, or with a deposit lie between the deposit and the total.

**Positions** MÖVE refuses for stock or article reasons (codes 7030 and 7013) do not stop the others: all refusals are
reported together once every position has been tried, and the retry creates only the positions MÖVE does not hold yet.
The order stops there, before the means of payment; see
[A refused position or head check](#a-refused-position-or-head-check).

### When a write fails

Writing the customer, head, delivery address, means of payment or a coupon is marked _in flight_ in the state before the
call goes out, because MÖVE cannot tell a second such write from the first.

- **A refusal whose answer shows MÖVE wrote nothing** (it could carry output and carried none) clears the mark. The
  step is retried by the next call.
- **Every other failure keeps the mark**: a timeout, a connection error, an unreadable answer, a missing number in the
  answer, or a refusal that carried output beside its exceptions. The retry then stops with an error until an operator
  reconciles the record, since the write may already be in MÖVE.
- **Any refusal of `setMeansOfPayment` or `createCoupon` always needs reconciliation by hand, even when MÖVE wrote
  nothing.** Neither operation returns output, so a refusal cannot show that nothing was written, and the mark stays.

The head check changes nothing in MÖVE and is simply retried.

### Reconciling

The stop message names the order, the operation and, where known, the sales contract and the coupon. An operator looks
in MÖVE for the record the message names, then edits the stored state of the order:

- **MÖVE holds the record:** record it in the state, remove `inFlight` and `inFlightCouponIndex`. What to record per
  step: for `customer`, store its number as `customerNumber` and set `step` to `head`; for `head`, store its number and
  type as `salesContractNumber` and `typeOfSalesContract` and set `step` to `deliveryAddress`, or `positions` when the
  order has no delivery address; for `deliveryAddress`, set `step` to `positions`; for `payment`, set `step` to
  `check`; for `coupons`, add the coupon number to `issuedCoupons`.
- **MÖVE does not hold it:** remove `inFlight` and `inFlightCouponIndex` only.

Removing the mark without recording what MÖVE holds writes the record a second time.

### A refused position or head check

A position MÖVE refuses with 7030 (stock could not be debited) or 7013 (article missing) leaves the state at
`step: "positions"`, with the refusals in `failedPositions` (`positionNumber`, `variantId`, `code`). A retry tries only
the positions MÖVE does not hold yet, so it goes through once MÖVE can book them, for example after stock arrives. The
state's `orderHash` refuses a retry with a changed order, so a corrected order cannot finish the same handover. A head
check MÖVE refuses leaves the state at `step: "check"`, and a retry runs the check again.

When a retry cannot succeed, an operator takes one of two ways out:

- **Complete the order in MÖVE.** Book the missing positions on the sales contract, set its means of payment and run
  its check there. Then set the state's `step` to `done`, keep `salesContractNumber` and `typeOfSalesContract` naming
  that contract, and remove `failedPositions`. A retry answers that contract without calling MÖVE. The vouchers the order
  sells are not issued, since the handover issues them only after its check: the operator issues them in MÖVE by hand.
- **Start over under a new number.** Cancel the sales contract `salesContractNumber` in MÖVE, delete the order's state
  under its key, and hand over the corrected order under a new `externalOrderNumber`. To book it to the customer the first
  run created, give it `customer: { "kind": "existing", "customerNumber": … }` with the state's `customerNumber`. That
  handover issues the vouchers the corrected order sells once its check passes; the first run issued none.

## Using the tokens in a project

`@laioutr-app/ametras/runtime` exports the `ametras/…` action tokens, the app's own component and link tokens (such as
`OrderAmetrasDetails`, `OrderItemAmetrasScheduling` and `ProductVariantStockLevelsLink`), and its errors for
`instanceof` checks: `AmetrasFeatureDisabledError`, `NotSchedulableError` and `NewsletterEmailUnknownError`.
Canonical tokens and errors, `OrderNotFoundError` among them, come from `@laioutr-core/canonical-types`.

```ts
import { AppointmentBookDeliveryAction, NotSchedulableError } from '@laioutr-app/ametras/runtime';
```

## Development

Requires Node.js 22.13 or newer and pnpm 10 or newer. The committed `.npmrc` maps the Laioutr scopes to
[npm.laioutr.cloud](https://npm.laioutr.cloud); log in once with `npm login --registry https://npm.laioutr.cloud`.

```bash
pnpm install
pnpm dev:prepare   # before lint and typecheck
pnpm dev           # the playground on http://localhost:3000
pnpm test
```

### Regenerating the MÖVE client

The client's operations and types are generated from the retailer's MÖVE WSDL and committed under
`src/runtime/server/moeve/generated/` (`operations.ts`, `types.ts`, `shapes.ts`, each marked "Do not edit"). When MÖVE
changes its interface, regenerate them from the new WSDL, which references its XSD by relative path:

```bash
pnpm generate:moeve <path-to-wsdl> src/runtime/server/moeve/generated
pnpm dev:prepare && pnpm lint && pnpm test:types && pnpm test
```

Keep the WSDL and XSD out of the repository: they describe one retailer's system. The generator's own test runs against a
small synthetic WSDL in `scripts/fixtures/`. Operations the Ametras documentation lists but a WSDL lacks are written by
hand in `src/runtime/server/moeve/documented-operations.ts`; check them against the new WSDL.

## Publishing

Releases run through [changesets](https://github.com/changesets/changesets) and publish to npm.laioutr.cloud,
where the committed `.npmrc` maps the `@laioutr-app` scope, with [npm trusted publishing](https://docs.npmjs.com/trusted-publishers), so CI needs no npm token and
every release carries provenance.

Day to day: run `pnpm changeset` to describe your change and merge it. The release workflow opens a
"chore: release" PR collecting the pending changesets; merging **that** builds and publishes.

### One-time setup per repository

1. **Repository secrets**
   - `NPM_LAIOUTR_TOKEN` — read access to npm.laioutr.cloud, so CI can install `@laioutr-core/*`.
   - `RELEASE_TOKEN` — a fine-grained PAT owned by the org, scoped to this repo, with **Contents:
     read and write** and **Pull requests: read and write**. A PR opened with the default
     `GITHUB_TOKEN` cannot trigger workflows, so release PRs would arrive with no CI and could never
     satisfy a required-status rule.

2. **Bootstrap the package on npm.** Trusted publishing is configured on a package that already
   exists, so the very first version has to be published by hand. `publishConfig.provenance` fails
   outside CI — there is no OIDC provider — so disable it for that one publish:

   ```bash
   pnpm prepack
   npm publish --access public --no-provenance
   ```

   A brand-new package can 404 on the registry for a few minutes afterwards. That is replication lag,
   not a failed publish; check again before re-running anything.

3. **Configure the trusted publisher** on the package's npm settings page: GitHub Actions,
   this repository, workflow `release.yml`. Every release after that is tokenless.

### Private publishing

If you want to publish a private package to npm.laioutr.cloud, you need to:

1. Log in with publish access: `npm login --registry https://npm.laioutr.cloud`, then enable **Publish** on the authorize screen. Keep the token in your user `~/.npmrc` — the project's `.npmrc` is committed.
2. Add this line to the root of the `package.json` file: `"publishConfig": { "registry": "https://npm.laioutr.cloud/" }`
3. Make sure your package-name follows the `@laioutr-org/<organization-slug>__<package-name>` format.

After that you can run `pnpm release` to publish the package to npm.laioutr.cloud.

More information for publishing can be found in the [NPM Guide](https://docs.laioutr.com/cockpit/project-settings/npm#publish-an-organization-package).

## Contribution

Follow the [setup guide](https://docs.laioutr.com/getting-started/next-steps/local-setup) to get started.

<!-- Badges -->

[npm-version-src]: https://img.shields.io/npm/v/@laioutr-app/ametras/latest.svg?style=flat&colorA=020420&colorB=00DC82
[npm-version-href]: https://npmjs.com/package/@laioutr-app/ametras
[license-src]: https://img.shields.io/npm/l/@laioutr-app/ametras.svg?style=flat&colorA=020420&colorB=00DC82
[license-href]: https://npmjs.com/package/@laioutr-app/ametras
[nuxt-src]: https://img.shields.io/badge/Nuxt-020420?logo=nuxt.js
[nuxt-href]: https://nuxt.com
[laioutr-src]: https://img.shields.io/badge/%F0%9F%A6%99_Laioutr_App-702DCE
[laioutr-href]: https://www.laioutr.com/
